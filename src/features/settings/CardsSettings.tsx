import { LockedButton, LockedValue } from '../../components/ui/Locked';
import { DEMO_LOCK } from '../../lib/locks';
import { useCallback, useEffect, useState } from 'react';
import { useDialogs } from '../../components/ui/dialogContext';
import { collection, getDoc, getDocs, deleteDoc, doc, query, addDoc, updateDoc, deleteField, writeBatch, where, Timestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { alertEndpoint, db, functions } from '../../firebase';
import { useDropzone } from 'react-dropzone';
import { parseStatement, extractText } from '../../lib/parser';
import { hasStatementDates, readStatement } from '../../lib/readStatement';
import { isPayment } from '../../lib/payments';
import { extractMerchantPattern } from '../../lib/categorize';
import { FilterSelect } from '../../components/ui/FilterSelect';
import { Modal, ModalBodyPanel } from '../../components/ui/Modal';
import type { CardProfile } from '../../types';
import alertScriptTemplate from '../../../scripts/gmail-alerts.gs?raw';
import { StevieLoader } from '../../components/ui/StevieLoader';

import { summaryErrorText, type SettingsProps } from './shared';
import { RowActions } from '../../components/ui/RowActions';
import { SectionHead } from '../../components/ui/SectionHead';
import { redactStatementText } from '../../../functions/src/redact';
import { cardName } from '../../lib/cardName';
import { deleteAll, transactionsOfStatements } from '../../lib/batchWrites';
import { CLAUDE_OFF, useClaudeAccess } from '../../lib/claudeAccess';


interface AlertStatus { connectedAt?: Timestamp; lastReceivedAt?: Timestamp; endingsSeen?: string[]; off?: boolean }

/** Days since the last alert (or since connecting), once it's 5 or more and alerts are on */
function alertsQuietDays(a: AlertStatus | null): number | null {
  if (!a?.connectedAt || a.off) return null;
  const last = (a.lastReceivedAt ?? a.connectedAt).toMillis();
  const days = Math.floor((Date.now() - last) / 86_400_000);
  return days >= 5 ? days : null;
}

function whenText(t?: Timestamp): string {
  if (!t) return '';
  return t.toDate().toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

interface GenerateResult {
  profile: {
    bankName: string;
    cardholders: string[];
    cardholderPatterns: string[];
    hasSections: boolean;
    useTwoDateFormat: boolean;
    creditIndicator: string;
    totalsLabels?: { purchases: string; credits: string };
  };
  mappings: Array<{ merchantPattern: string; category: string }>;
}

type AddCardStep = 'idle' | 'label' | 'upload' | 'processing' | 'done';

export function CardsSettings({ householdId, customCategories }: SettingsProps) {
  const dialogs = useDialogs();
  // Automatic purchases: BMO alert emails, sent by a script in Gmail
  const [alertStatus, setAlertStatus] = useState<AlertStatus | null>(null);
  const [alertSetup, setAlertSetup] = useState<{ open: boolean; making?: boolean; script?: string; error?: string; copied?: boolean }>({ open: false });
  const [alertBusy, setAlertBusy] = useState(false);

  const loadAlertStatus = useCallback(async () => {
    try {
      const snap = await getDoc(doc(db, 'households', householdId));
      setAlertStatus((snap.get('alerts') as AlertStatus | undefined) ?? null);
    } catch (err) {
      console.error('Failed to load automatic purchases status:', err);
    }
  }, [householdId]);
  useEffect(() => { loadAlertStatus(); }, [loadAlertStatus]);
  // Opening the window only shows the steps; a new key (which stops any old script) is made on request
  const openAlertSetup = () => setAlertSetup({ open: true });
  const makeAlertScript = async () => {
    setAlertSetup({ open: true, making: true });
    try {
      const call = httpsCallable<void, { key: string }>(functions, 'createAlertConnection');
      const { data } = await call();
      const script = alertScriptTemplate.replace('__ENDPOINT__', alertEndpoint).replace('__KEY__', data.key);
      setAlertSetup((a) => (a.open ? { open: true, script } : a));
      loadAlertStatus();
      dialogs.notify('Script made. Copy it into Apps Script');
    } catch (err) {
      setAlertSetup((a) => (a.open ? { open: true, error: summaryErrorText(err) } : a));
    }
  };
  const copyAlertScript = async () => {
    if (!alertSetup.script) return;
    try {
      await navigator.clipboard.writeText(alertSetup.script);
      setAlertSetup((a) => ({ ...a, copied: true }));
      dialogs.notify('Script copied');
    } catch {
      setAlertSetup((a) => ({ ...a, error: 'Couldn’t copy. Select the script and copy it yourself.' }));
    }
  };
  const [managingAlerts, setManagingAlerts] = useState(false);
  /** The switch in Manage: saved with Save, dropped with Cancel */
  const [alertsOnDraft, setAlertsOnDraft] = useState(true);
  const openManageAlerts = () => { setAlertsOnDraft(!alertStatus?.off); setManagingAlerts(true); };
  const disconnectAlerts = async () => {
    if (!await dialogs.confirm({
      title: 'Disconnect alerts?',
      body: 'New BMO alerts stop being added. Purchases already added stay until your statement replaces them.',
      confirmLabel: 'Disconnect',
      destructive: true,
    })) return;
    setAlertBusy(true);
    try {
      await httpsCallable(functions, 'removeAlertConnection')();
      await loadAlertStatus();
      dialogs.notify('Alerts disconnected');
    } catch (err) {
      dialogs.notify(summaryErrorText(err));
    } finally {
      setAlertBusy(false);
    }
  };
  const setAlertsOn = async (on: boolean) => {
    setAlertStatus((a) => ({ ...a, off: !on }));
    try {
      await updateDoc(doc(db, 'households', householdId), { 'alerts.off': !on });
      dialogs.notify(on ? 'Alerts turned on' : 'Alerts paused');
    } catch (err) {
      console.error('Failed to save automatic purchases setting:', err);
      setAlertStatus((a) => ({ ...a, off: on }));
      dialogs.notify('Couldn’t save that. Try again.');
    }
  };
  /** Whose card an alert's last four digits are: saved on that card, and filled in on purchases already added */
  const assignCardEnding = async (ending: string, value: string) => {
    const [profileId, ...rest] = value.split('|');
    const name = rest.join('|');
    const batch = writeBatch(db);
    for (const p of cardProfiles) {
      const ref = doc(db, 'households', householdId, 'cardProfiles', p.id);
      if (p.id === profileId) batch.update(ref, { [`alertEndings.${ending}`]: name });
      else if (p.alertEndings && ending in p.alertEndings) batch.update(ref, { [`alertEndings.${ending}`]: deleteField() });
    }
    if (profileId) {
      const txns = await getDocs(query(collection(db, 'households', householdId, 'transactions'), where('cardEnding', '==', ending)));
      for (const t of txns.docs) {
        if (t.get('source') === 'alert' && t.get('cardProfileId') === profileId) batch.update(t.ref, { cardholder: name });
      }
    }
    try {
      await batch.commit();
      await fetchCardProfiles();
      dialogs.notify(profileId ? `Card ending ${ending} is ${name || 'no one'}’s` : `Card ending ${ending} unassigned`);
    } catch (err) {
      console.error('Failed to save card ending:', err);
      dialogs.notify('Couldn’t save that. Try again.');
    }
  };
  const [cardProfiles, setCardProfiles] = useState<(CardProfile & { id: string })[]>([]);
  /** Alerts only read BMO's emails (functions/src/alerts.ts › isBmoSender), so they need a BMO card */
  // Card setup, statement reading and purchase alerts all use Claude
  const claude = useClaudeAccess(householdId);
  const alertsPossible = cardProfiles.some((p) => /bmo|montreal/i.test(`${p.bankName} ${p.cardLabel}`));
  const [addCardStep, setAddCardStep] = useState<AddCardStep>('idle');
  const [newCardLabel, setNewCardLabel] = useState('');
  const [addCardError, setAddCardError] = useState('');
  const [addCardResult, setAddCardResult] = useState('');

  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [editCardLabel, setEditCardLabel] = useState('');
  const [editBankName, setEditBankName] = useState('');
  const [editCardholders, setEditCardholders] = useState('');
  const [editCardholderPatterns, setEditCardholderPatterns] = useState('');
  const [editHasSections, setEditHasSections] = useState(false);
  const [editCardError, setEditCardError] = useState('');

  // The empty row waits for the first read, so it doesn't flash before the cards arrive
  const [cardsLoaded, setCardsLoaded] = useState(false);
  const fetchCardProfiles = useCallback(async () => {
    try {
      const snap = await getDocs(collection(db, 'households', householdId, 'cardProfiles'));
      setCardProfiles(snap.docs.map((d) => ({ id: d.id, ...d.data() } as CardProfile & { id: string })));
    } finally {
      setCardsLoaded(true);
    }
  }, [householdId]);
  useEffect(() => { fetchCardProfiles(); }, [fetchCardProfiles]);
  const deleteCardDoc = async (id: string) => {
    await deleteDoc(doc(db, 'households', householdId, 'cardProfiles', id));
    fetchCardProfiles();
  };

  // A card goes with its statements and their purchases: left behind, they'd count on the dashboard
  // under a card that no longer exists
  const removeCard = async (id: string) => {
    const p = cardProfiles.find((c) => c.id === id);
    let stmtIds: string[] = [];
    try {
      const snap = await getDocs(query(collection(db, 'households', householdId, 'statements'), where('cardProfileId', '==', id)));
      stmtIds = snap.docs.map((d) => d.id);
    } catch (err) {
      console.error('Count statements error:', err);
      dialogs.notify('Couldn’t check this card’s statements. Try again.');
      return;
    }
    const name = p ? `“${p.cardLabel}” (${p.bankName})` : 'This card';
    const body = stmtIds.length
      ? `${name} will be removed, with its ${stmtIds.length === 1 ? 'statement' : `${stmtIds.length} statements`} and their purchases.`
      : `${name} will be removed.`;
    if (!await dialogs.confirm({ title: 'Remove card?', body, confirmLabel: 'Remove', destructive: true })) return;
    try {
      if (stmtIds.length) {
        const txns = await transactionsOfStatements(db, householdId, stmtIds);
        await deleteAll(db, [
          ...txns.map((d) => d.ref),
          ...stmtIds.map((sid) => doc(db, 'households', householdId, 'statements', sid)),
        ]);
      }
      await deleteCardDoc(id);
      dialogs.notify('Card removed');
    } catch (err) {
      console.error('Remove error:', err);
      dialogs.notify('Couldn’t remove that. Try again.');
    }
  };
  const onDrop = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    setAddCardError('');
    setAddCardStep('processing');

    try {
      const buffer = await files[0].arrayBuffer();
      const pdfText = await extractText(new Uint8Array(buffer.slice(0)));
      const parsed = await parseStatement(new Uint8Array(buffer.slice(0)), []);

      const merchantMap = new Map<string, string>();
      for (const txn of parsed.transactions) {
        if (txn.isCredit) continue;
        const pattern = extractMerchantPattern(txn.description);
        if (pattern && !merchantMap.has(pattern)) {
          merchantMap.set(pattern, txn.description);
        }
      }

      if (merchantMap.size === 0) {
        setAddCardError('No merchant transactions found. Try a different file.');
        setAddCardStep('upload');
        return;
      }

      const descriptions = Array.from(merchantMap.values());
      const generateMappings = httpsCallable<
        { descriptions: string[]; pdfText: string; customCategories?: string[] },
        GenerateResult
      >(functions, 'generateMappings');

      const result = await generateMappings({ descriptions, pdfText: redactStatementText(pdfText), customCategories: customCategories.map((c) => c.name) });

      // Save card profile
      const profile: Omit<CardProfile, 'id'> = {
        cardLabel: cardName(newCardLabel, result.data.profile.bankName),
        bankName: result.data.profile.bankName || 'Unknown',
        cardholders: result.data.profile.cardholders || [],
        cardholderPatterns: result.data.profile.cardholderPatterns || [],
        hasSections: result.data.profile.hasSections ?? false,
        useTwoDateFormat: result.data.profile.useTwoDateFormat ?? true,
        creditIndicator: result.data.profile.creditIndicator || 'CR',
        ...(result.data.profile.totalsLabels ? { totalsLabels: result.data.profile.totalsLabels } : {}),
      };
      const cardProfileRef = await addDoc(collection(db, 'households', householdId, 'cardProfiles'), profile);

      // Build Claude category lookup
      const claudeCategories = new Map<string, string>();
      for (const m of result.data.mappings) {
        const key = m.merchantPattern?.toLowerCase().trim();
        if (key && m.category) claudeCategories.set(key, m.category);
      }

      // Save new mappings using our extractMerchantPattern (skip duplicates)
      const existingSnap = await getDocs(collection(db, 'households', householdId, 'categoryMappings'));
      const existingPatterns = new Set(existingSnap.docs.map((d) => String(d.get('merchantPattern'))));
      const mappingsCol = collection(db, 'households', householdId, 'categoryMappings');

      for (const [pattern, desc] of merchantMap) {
        if (existingPatterns.has(pattern)) continue;
        existingPatterns.add(pattern);

        let category = 'Other';
        const descLower = desc.toLowerCase();
        const patternWords = pattern.split(/\s+/);

        for (const [claudePattern, claudeCategory] of claudeCategories) {
          if (
            descLower.includes(claudePattern) ||
            claudePattern.includes(pattern) ||
            patternWords.some((w) => w.length > 2 && claudePattern.includes(w)) ||
            claudePattern.split(/\s+/).some((w: string) => w.length > 2 && descLower.includes(w))
          ) {
            category = claudeCategory;
            break;
          }
        }

        // Don't save "Other" mappings — let the built-in keyword engine handle those
        if (category === 'Other') continue;

        await addDoc(mappingsCol, { merchantPattern: pattern, category, cardProfileId: cardProfileRef.id });
      }

      // Re-parse with new profile + all mappings, then save statement & transactions
      const allMappingsSnap = await getDocs(collection(db, 'households', householdId, 'categoryMappings'));
      const allMappings = allMappingsSnap.docs.map((d) => d.data() as { merchantPattern: string; category: string });

      // Keep a copy of bytes for re-parse (pdfjs detaches ArrayBuffer)
      const fileBytes = new Uint8Array(buffer.slice(0));
      // Read the way an upload in Statements is read (the app's own reading, then Claude's for a statement
      // the app can't check), so any bank's statement works the same from here
      const read = (await readStatement(new Uint8Array(fileBytes), allMappings, profile as CardProfile)).parsed;
      // Payments to the card aren't purchases: left out, as an upload in Statements does
      const reParsed = { ...read, transactions: read.transactions.filter((t) => !isPayment(t)) };

      let txnCount = 0;
      // The card is new, so none of its statements can be here yet: a statement with the same closing date is
      // another card's, and doesn't stop this one

      // A statement is only kept with its dates: without them it can't go in any month
      const datesFound = hasStatementDates(reParsed);
      if (reParsed.transactions.length > 0 && datesFound) {
        const stmtRef = await addDoc(collection(db, 'households', householdId, 'statements'), {
          filename: files[0].name,
          statementDate: reParsed.statementDate,
          periodStart: reParsed.periodStart,
          periodEnd: reParsed.periodEnd,
          totalBalance: reParsed.totalBalance,
          uploadedAt: Timestamp.now(),
          status: 'finalized',
          cardProfileId: cardProfileRef.id,
        });

        const txnCol = collection(db, 'households', householdId, 'transactions');
        for (let i = 0; i < reParsed.transactions.length; i += 500) {
          const batch = writeBatch(db);
          const chunk = reParsed.transactions.slice(i, i + 500);
          for (const txn of chunk) {
            const ref = doc(txnCol);
            batch.set(ref, {
              statementId: stmtRef.id,
              transDate: txn.transDate,
              postingDate: txn.postingDate,
              description: txn.description,
              amount: txn.amount,
              isCredit: txn.isCredit,
              cardholder: txn.cardholder,
              category: txn.category,
              confirmed: txn.confirmed,
              cardProfileId: cardProfileRef.id,
            });
          }
          await batch.commit();
        }
        txnCount = reParsed.transactions.length;
      }

      // What happened, in words: the purchases added, or why none were
      setAddCardResult(txnCount > 0
        ? `${profile.cardLabel} added, with ${txnCount} purchase${txnCount === 1 ? '' : 's'} from its statement.`
        : !datesFound && reParsed.transactions.length > 0
          ? `${profile.cardLabel} added. Its statement’s dates couldn’t be found, so its purchases weren’t added: upload the statement in Statements.`
          : `${profile.cardLabel} added. No purchases were found on its statement.`);
      setAddCardStep('done');
      dialogs.notify('Card added');
      fetchCardProfiles();
    } catch (err) {
      console.error('Add card error:', err);
      setAddCardError(err instanceof Error ? err.message : 'Something went wrong.');
      setAddCardStep('upload');
    }
  }, [householdId, newCardLabel, fetchCardProfiles, customCategories, dialogs]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'application/pdf': ['.pdf'] },
    maxFiles: 1,
    disabled: addCardStep !== 'upload',
  });

  const startAddCard = () => {
    setEditingCardId(null);
    setEditCardError('');
    setNewCardLabel('');
    setAddCardError('');
    setAddCardResult('');
    setAddCardStep('label');
  };

  const startEditCard = (p: CardProfile & { id: string }) => {
    setAddCardStep('idle');
    setAddCardError('');
    setAddCardResult('');
    setEditingCardId(p.id);
    setEditCardLabel(p.cardLabel);
    setEditBankName(p.bankName);
    setEditCardholders(p.cardholders.join(', '));
    setEditCardholderPatterns(p.cardholderPatterns.join(', '));
    setEditHasSections(p.hasSections);
    setEditCardError('');
  };

  const cancelEditCard = () => {
    setEditingCardId(null);
    setEditCardError('');
  };

  const cancelAddCard = () => {
    setAddCardStep('idle');
    setNewCardLabel('');
    setAddCardError('');
    setAddCardResult('');
  };

  const closeAddCardModal = () => {
    if (addCardStep === 'processing') return;
    cancelAddCard();
  };

  const saveEditCard = async () => {
    if (!editingCardId) return;
    const label = editCardLabel.trim();
    if (!label) {
      setEditCardError('Give your card a name');
      return;
    }
    setEditCardError('');
    const holders = editCardholders
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const patterns = editCardholderPatterns
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      await updateDoc(doc(db, 'households', householdId, 'cardProfiles', editingCardId), {
        cardLabel: label,
        bankName: editBankName.trim() || 'Unknown',
        cardholders: holders,
        cardholderPatterns: patterns,
        hasSections: editHasSections,
      });
      setEditingCardId(null);
      fetchCardProfiles();
      dialogs.notify('Card saved');
    } catch (err) {
      console.error('Save card error:', err);
      setEditCardError(err instanceof Error ? err.message : 'Could not save.');
    }
  };

  return (
    <>
          {/* Card Profiles Section */}
          <SectionHead
            title="Credit cards"
            hint="How each card's statements are read."
            action={claude && (DEMO_LOCK ? (
              <LockedButton reason={DEMO_LOCK.cards} className="btn btn-sm section-head-action">Add card</LockedButton>
            ) : (
              <button
                type="button"
                className="btn btn-sm section-head-action"
                onClick={startAddCard}
                disabled={addCardStep !== 'idle'}
              >
                Add card
              </button>
            ))}
          />

          <div className="table-wrapper">
            <table className="data-table cards-table">
              <thead>
                <tr>
                  <th>Card</th>
                  <th>Bank</th>
                  <th>Cardholders</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {cardsLoaded && cardProfiles.length === 0 && (
                  <tr>
                    <td colSpan={4} className="empty-state" style={{ padding: '20px 14px', borderBottom: 'none' }}>
                      {claude ? 'No cards yet. Add one to start uploading statements.' : `No cards yet. Setting one up ${CLAUDE_OFF.charAt(0).toLowerCase()}${CLAUDE_OFF.slice(1)}`}
                    </td>
                  </tr>
                )}
                {cardProfiles.map((p) => (
                  <tr key={p.id} className="income-row">
                    <td className="primary-cell">
                      <strong className="income-person">{p.cardLabel}</strong>
                    </td>
                    <td className="meta-cell">{p.bankName}</td>
                    <td className="meta2-cell">{p.cardholders.join(', ') || '—'}</td>
                    <td className="actions-cell">
                      {DEMO_LOCK ? (
                        <RowActions title={p.cardLabel} actions={[{ label: 'Edit', locked: true, onSelect: () => dialogs.notify(DEMO_LOCK?.cards ?? '') }]}>
                          <LockedButton reason={DEMO_LOCK.cards} className="btn btn-xs">Edit</LockedButton>
                        </RowActions>
                      ) : (
                        <RowActions title={p.cardLabel} actions={[{ label: 'Edit', onSelect: () => startEditCard(p) }]}>
                          <button type="button" className="btn btn-xs" onClick={() => startEditCard(p)}>
                            Edit
                          </button>
                        </RowActions>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Automatic purchases Section: alerts are read by Claude, so it's left out without it. */}
          {claude && <>
          {/* Automatic purchases Section. Alerts are BMO's only for now: a household without a BMO card is told
              what to do instead, rather than shown BMO's setup */}
          <SectionHead
            title="Automatic purchases"
            hint={alertsPossible
              ? 'Purchases from BMO alert emails show up as they happen. Your statement upload still checks them.'
              : 'Purchase alerts work with BMO cards for now. For other cards, add this month’s purchases from a screenshot in Transactions, and upload the statement when it comes.'}
          />
          <div className="table-wrapper">
            <table className="data-table fixed-expenses-table">
              <thead>
                <tr>
                  <th>Source</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr className="income-row">
                  <td className="primary-cell"><strong>BMO purchase alerts</strong></td>
                  <td className="meta-cell">
                    {!alertStatus?.connectedAt
                      ? alertsPossible ? 'Not set up' : 'Only for BMO cards'
                      : alertStatus.off
                        ? 'Off. New alerts are ignored.'
                      : alertStatus.lastReceivedAt
                        ? `Connected. Last purchase added ${whenText(alertStatus.lastReceivedAt).replace(/\.$/, '')}.`
                        : `Connected ${whenText(alertStatus.connectedAt)}. Waiting for the first alert.`}
                    {alertsQuietDays(alertStatus) !== null && (
                      <span className="alerts-quiet-note">
                        Nothing for {alertsQuietDays(alertStatus)} days. If you’ve used your card, the Gmail script may have stopped: open it in Apps Script and run setup again.
                      </span>
                    )}
                  </td>
                  <td className="actions-cell">
                    <div className="summary-email-actions">
                      {DEMO_LOCK && (alertStatus?.connectedAt || alertsPossible) ? (
                        <LockedButton reason={DEMO_LOCK.alerts} className="btn btn-xs">{alertStatus?.connectedAt ? 'Manage' : 'Set up'}</LockedButton>
                      ) : alertStatus?.connectedAt ? (
                        <button type="button" className="btn btn-xs" onClick={() => openManageAlerts()}>Manage</button>
                      ) : alertsPossible ? (
                        <button type="button" className="btn btn-xs" onClick={openAlertSetup}>Set up</button>
                      ) : null}
                    </div>
                  </td>
                </tr>
                {(alertStatus?.endingsSeen ?? []).map((ending) => {
                  const owner = cardProfiles.find((p) => p.alertEndings && ending in p.alertEndings);
                  const value = owner ? `${owner.id}|${owner.alertEndings![ending]}` : '';
                  return (
                    <tr key={ending}>
                      <td className="primary-cell">Card ending {ending}</td>
                      <td className="meta-cell">{owner ? `${owner.alertEndings![ending] || 'No one'} on ${owner.cardLabel}` : 'Whose card is this?'}</td>
                      <td className="actions-cell">
                        {(() => {
                          const options = [
                            { value: '', label: 'Not assigned' },
                            ...cardProfiles.flatMap((p) => p.cardholders.map((name) => ({
                              value: `${p.id}|${name}`,
                              label: cardProfiles.length > 1 ? `${name.split(' ')[0] || name} · ${p.cardLabel}` : name,
                            }))),
                          ];
                          return DEMO_LOCK
                            ? <LockedValue reason={DEMO_LOCK.cards}>{options.find((o) => o.value === value)?.label ?? 'Not assigned'}</LockedValue>
                            : <FilterSelect compact value={value} onChange={(v) => assignCardEnding(ending, v)} options={options} />;
                        })()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>}
      <Modal
        open={managingAlerts}
        onClose={() => setManagingAlerts(false)}
        title="BMO purchase alerts"
        description="A Gmail script adds each BMO alert's purchase here, checking every 10 minutes."
      >
        <ModalBodyPanel>
          <dl className="modal-facts">
            <div><dt>Connected</dt><dd>{alertStatus?.connectedAt ? whenText(alertStatus.connectedAt) : 'Not set up'}</dd></div>
            <div><dt>Last purchase</dt><dd>{alertStatus?.lastReceivedAt ? whenText(alertStatus.lastReceivedAt) : 'None yet'}</dd></div>
          </dl>
          <label className="alerts-manage-switch">
            <span className="alerts-manage-switch-text">
              <strong>Add purchases from alerts</strong>
              <span className="modal-note">Turn off to pause without losing the setup.</span>
            </span>
            <span className="fixed-expense-toggle">
              <input
                type="checkbox"
                aria-label="Add purchases from alerts"
                checked={alertsOnDraft}
                onChange={(e) => setAlertsOnDraft(e.target.checked)}
              />
              <span className="fixed-expense-toggle-track" />
            </span>
          </label>
          <p className="modal-note">To use another Gmail or start over, disconnect, then set it up again. The old script stops working right away.</p>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          <button type="button" className="btn btn-remove" disabled={alertBusy} onClick={async () => { setManagingAlerts(false); await disconnectAlerts(); }}>
            Disconnect
          </button>
          <button type="button" className="btn" onClick={() => setManagingAlerts(false)}>Cancel</button>
          <button type="button" className="btn btn-save" onClick={() => { setManagingAlerts(false); if (alertsOnDraft === Boolean(alertStatus?.off)) void setAlertsOn(alertsOnDraft); }}>Save</button>
        </div>
      </Modal>

      <Modal
        open={alertSetup.open}
        onClose={() => setAlertSetup({ open: false })}
        title="Set up automatic purchases"
        description="Do this once, on a computer, signed in to the Gmail that gets your BMO alerts."
        panelClassName="modal-panel--alert-setup"
      >
        <ModalBodyPanel>
          <ol className="alert-setup-steps">
            <li>Copy the script below. It has your household's own key in it, so keep it to yourself.</li>
            <li>Go to <a href="https://script.google.com/home/projects/create" target="_blank" rel="noreferrer">script.google.com</a> to make a new project. Replace everything in it with the script, then save.</li>
            <li>In the menu at the top, pick <strong>setup</strong> and press <strong>Run</strong>. Google asks you to allow it to read your Gmail and connect to an outside service. Allow both.</li>
          </ol>
          <p className="hint">
            From then on it checks every 10 minutes. It only reads emails from bmo.com, and moves purchase alerts out of your inbox once they're added. The script is shown once. To start over later, open Manage, disconnect, then set it up again.
          </p>
          {alertSetup.script ? (
            <textarea className="alert-setup-script" readOnly value={alertSetup.script} onFocus={(e) => e.currentTarget.select()} aria-label="Gmail script" />
          ) : alertSetup.making && !alertSetup.error ? (
            <p className="summary-preview-message">Making your key…</p>
          ) : (
            <div className="alert-setup-make">
              {alertSetup.error && <p className="summary-preview-message summary-preview-message--error">{alertSetup.error}</p>}
              <button type="button" className="btn btn-save" onClick={makeAlertScript}>Make my script</button>
            </div>
          )}
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          {alertSetup.script ? (
            <>
              <button type="button" className="btn" onClick={copyAlertScript}>{alertSetup.copied ? 'Copied' : 'Copy script'}</button>
              <button type="button" className="btn btn-save" onClick={() => setAlertSetup({ open: false })}>Done</button>
            </>
          ) : (
            <button type="button" className="btn" onClick={() => setAlertSetup({ open: false })}>Cancel</button>
          )}
        </div>
      </Modal>

      <Modal
        open={addCardStep !== 'idle'}
        onClose={closeAddCardModal}
        title={
          addCardStep === 'label'
            ? 'Add card'
            : addCardStep === 'upload'
              ? 'Upload statement'
              : addCardStep === 'processing'
                ? 'Adding card…'
                : 'Card added'
        }
        description={
          addCardStep === 'label'
            ? 'Name this card, or leave it blank to name it after the bank. Then upload a statement so the app learns its layout.'
            : addCardStep === 'upload'
              ? newCardLabel.trim() ? `PDF for “${newCardLabel.trim()}”.` : 'A statement PDF from this card.'
              : addCardStep === 'processing'
                ? 'Analyzing statement format and merchants…'
                : undefined
        }
        panelClassName="modal-panel--add-card"
        closeOnBackdropClick={addCardStep !== 'processing'}
        showCloseButton={addCardStep !== 'processing'}
      >
        {addCardStep === 'label' && (
          <>
            <ModalBodyPanel>
              <div className="edit-card-panel-fields">
                <label className="edit-card-field">
                  <span className="edit-card-field-label">Card name <span className="edit-card-field-optional">(optional)</span></span>
                  <input
                    type="text"
                    className="text-input"
                    placeholder="e.g. TD Visa"
                    value={newCardLabel}
                    onChange={(e) => setNewCardLabel(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        setAddCardError('');
                        setAddCardStep('upload');
                      }
                    }}
                  />
                </label>
              </div>
            </ModalBodyPanel>
            <div className="edit-card-panel-actions">
              <button type="button" className="btn" onClick={cancelAddCard}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-save"
                onClick={() => {
                  setAddCardError('');
                  setAddCardStep('upload');
                }}
              >
                Next
              </button>
            </div>
            {addCardError && <p className="login-error household-inline-error edit-card-panel-error">{addCardError}</p>}
          </>
        )}
        {addCardStep === 'upload' && (
          <>
            <ModalBodyPanel>
              <div
                {...getRootProps()}
                className={`dropzone add-card-dropzone ${isDragActive ? 'active' : ''}`}
              >
                <input {...getInputProps()} />
                <div className="dropzone-content">
                  <p>{isDragActive ? 'Drop here...' : 'Drag & drop a statement PDF'}</p>
                </div>
              </div>
            </ModalBodyPanel>
            <div className="edit-card-panel-actions">
              <button type="button" className="btn" onClick={cancelAddCard}>
                Cancel
              </button>
            </div>
            {addCardError && <p className="login-error household-inline-error edit-card-panel-error">{addCardError}</p>}
          </>
        )}
        {addCardStep === 'processing' && (
          <ModalBodyPanel>
            <div className="onboarding-processing">
              <StevieLoader size="sm" label="Reading the statement. This can take a minute." />
            </div>
          </ModalBodyPanel>
        )}
        {addCardStep === 'done' && (
          <>
            <ModalBodyPanel>
              <p className="add-card-success modal-add-card-done-msg">{addCardResult}</p>
            </ModalBodyPanel>
            <div className="edit-card-panel-actions">
              <button type="button" className="btn btn-save" onClick={cancelAddCard}>
                Done
              </button>
            </div>
          </>
        )}
      </Modal>

      <Modal
        open={editingCardId !== null}
        onClose={cancelEditCard}
        title="Edit card"
        description="Re-upload statements after changing parser settings for them to take effect."
      >
        <ModalBodyPanel>
          <div className="edit-card-panel-fields">
            <label className="edit-card-field">
              <span className="edit-card-field-label">Card</span>
              <input
                type="text"
                className="text-input"
                value={editCardLabel}
                onChange={(e) => setEditCardLabel(e.target.value)}
              />
            </label>
            <label className="edit-card-field">
              <span className="edit-card-field-label">Bank</span>
              <input
                type="text"
                className="text-input"
                value={editBankName}
                onChange={(e) => setEditBankName(e.target.value)}
              />
            </label>
            <label className="edit-card-field">
              <span className="edit-card-field-label">Cardholders</span>
              <input
                type="text"
                className="text-input"
                placeholder="Comma-separated names, e.g. Alex Morgan, Sam Lee"
                value={editCardholders}
                onChange={(e) => setEditCardholders(e.target.value)}
              />
            </label>
            <label className="edit-card-field">
              <span className="edit-card-field-label">Statement patterns</span>
              <input
                type="text"
                className="text-input"
                placeholder="Exact text from PDF, e.g. MR ALEX MORGAN, MS SAM LEE"
                value={editCardholderPatterns}
                onChange={(e) => setEditCardholderPatterns(e.target.value)}
              />
              <span className="edit-card-field-hint">The exact names as printed on the statement, used to split transactions by cardholder.</span>
            </label>
            <label className="joint-card-toggle">
              <input
                type="checkbox"
                checked={editHasSections}
                onChange={(e) => setEditHasSections(e.target.checked)}
              />
              <span>Statement has separate sections per cardholder</span>
            </label>
          </div>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          {editingCardId && (
            <button type="button" className="btn btn-remove" onClick={() => { const id = editingCardId; cancelEditCard(); void removeCard(id); }}>
              Remove
            </button>
          )}
          <button type="button" className="btn" onClick={cancelEditCard}>
            Cancel
          </button>
          <button type="button" className="btn btn-save" onClick={() => void saveEditCard()}>
            Save
          </button>
        </div>
        {editCardError && (
          <p className="login-error household-inline-error edit-card-panel-error">{editCardError}</p>
        )}
      </Modal>

    </>
  );
}
