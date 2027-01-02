import { DemoLock, LockedButton } from '../../components/ui/Locked';
import { DEMO_LOCK } from '../../lib/locks';
import { useCallback, useEffect, useState } from 'react';
import { isPayment } from '../../lib/payments';
import type { ReactNode } from 'react';
import { useDropzone } from 'react-dropzone';
import { collection, addDoc, getDocs, deleteDoc, doc, query, where, writeBatch, Timestamp, orderBy, updateDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import type { TotalsCheck } from '../../lib/parser';
import { hasStatementDates, readStatement } from '../../lib/readStatement';
import type { CategoryMapping } from '../../lib/categorize';
import { reconcileBillingPeriod } from '../../lib/statementPeriod';
import { Modal, ModalBodyPanel } from '../../components/ui/Modal';
import type { CardProfile } from '../../types';
import { spendingYear, type MonthBasis } from '../../lib/spendingMonth';
import { deleteAll, transactionsOfStatements } from '../../lib/batchWrites';
import { reconcile, type LivePurchase, type Reconciled } from '../../lib/reconcile';
import { FileText, Lock } from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { CLAUDE_OFF, useClaudeAccess } from '../../lib/claudeAccess';
import { RowActions } from '../../components/ui/RowActions';
import { RecheckStatement } from './RecheckStatement';
import { useDialogs } from '../../components/ui/dialogContext';
import { BackButton } from '../../components/ui/BackButton';
import { StevieLoader } from '../../components/ui/StevieLoader';
import { useSlowLoading } from '../../hooks/useSlowLoading';

interface Props {
  /** Whether statements count in the month money was spent or the month the bill is paid */
  monthBasis: MonthBasis;
  onUploaded: (newStatementId?: string) => void;
  householdId: string;
  closedYears: string[];
  /** '' = all years; decides which year group starts expanded */
  selectedYear: string;
  /** Phones: back to the dashboard */
  onBack?: () => void;
  /** Open Settings › Cards, when there's no card to upload to yet */
  onSetUpCard?: () => void;
}

interface StatementInfo {
  id: string;
  statementDate: string;
  periodStart: string;
  periodEnd: string;
  totalBalance: number;
  filename: string;
  cardProfileId?: string;
  status?: string;
  /** Closed from purchase alerts alone; uploading its statement replaces it */
  closedWithoutStatement?: boolean;
}

function formatStmtDate(dateStr: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [, m, d] = dateStr.split('-');
  return `${months[parseInt(m, 10) - 1]} ${parseInt(d, 10)}`;
}

/** "Nov 4 to Dec 3, 2026", or "Dec 4, 2025 to Jan 3, 2026" across a year */
function formatPeriod(start: string, end: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(start) || !/^\d{4}-\d{2}-\d{2}/.test(end)) return `${start} to ${end}`;
  const sy = start.slice(0, 4), ey = end.slice(0, 4);
  return sy === ey ? `${formatStmtDate(start)} to ${formatStmtDate(end)}, ${ey}` : `${formatStmtDate(start)}, ${sy} to ${formatStmtDate(end)}, ${ey}`;
}

function fmtMoney(n: number): string {
  return n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });
}

/** Purchases in an open statement that the uploaded statement replaces, keeping what was done to them */
const LIVE_SOURCES = new Set(['alert', 'manual', 'screenshot']);

export function StatementsPage({ onUploaded, householdId, closedYears, selectedYear, monthBasis, onBack, onSetUpCard }: Props) {
  const claude = useClaudeAccess(householdId);
  const dialogs = useDialogs();
  const [status, setStatus] = useState<'idle' | 'uploading' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');
  // What changed against the purchases that came in from alerts, shown until Done
  const [recon, setRecon] = useState<{ summary: Reconciled<never>['summary'] | null; check: TotalsCheck; statementId: string } | null>(null);
  const [fileName, setFileName] = useState('');
  const [statements, setStatements] = useState<StatementInfo[]>([]);
  const [cardProfiles, setCardProfiles] = useState<CardProfile[]>([]);
  // Until the first reads come back, "no statements" isn't known: nothing (or Stevie, if slow) shows
  const [loaded, setLoaded] = useState(false);
  const slow = useSlowLoading(!loaded);
  const [selectedProfileId, setSelectedProfileId] = useState('');
  // Re-check: read an uploaded statement's PDF again with today's parser
  const [recheckTarget, setRecheckTarget] = useState<StatementInfo | null>(null);
  /** The statement whose Manage dialog is open: Re-check and Remove live there */
  const [managing, setManaging] = useState<StatementInfo | null>(null);
  /** Card groups the person has folded away; every group starts open, new ones included */
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [uploadModalCardId, setUploadModalCardId] = useState<string | null>(null);
  /** Manual expand/collapse of year groups, keyed `${groupKey}:${year}` */
  const [yearToggles, setYearToggles] = useState<Map<string, boolean>>(new Map());

  const fetchStatements = useCallback(async () => {
    const snap = await getDocs(
      query(collection(db, 'households', householdId, 'statements'), orderBy('statementDate', 'desc'))
    );
    setStatements(snap.docs.map((d) => ({ id: d.id, ...d.data() } as StatementInfo)));
  }, [householdId]);

  const fetchCardProfiles = useCallback(async () => {
    const snap = await getDocs(collection(db, 'households', householdId, 'cardProfiles'));
    const profiles = snap.docs.map((d) => ({ id: d.id, ...d.data() } as CardProfile));
    setCardProfiles(profiles);
    if (profiles.length === 1) setSelectedProfileId(profiles[0].id!);
  }, [householdId]);

  useEffect(() => {
    // Loading from Firestore: the state is set once the reads come back, not during the effect
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void Promise.all([fetchStatements(), fetchCardProfiles()]).finally(() => setLoaded(true));
  }, [fetchStatements, fetchCardProfiles]);

  const onDrop = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setStatus('uploading');
      setFileName(files[0].name);
      setMessage('');

      try {
        const buffer = await files[0].arrayBuffer();
        const data = new Uint8Array(buffer);

        const mappingsSnap = await getDocs(collection(db, 'households', householdId, 'categoryMappings'));
        const mappings: CategoryMapping[] = mappingsSnap.docs.map((doc) => doc.data() as CategoryMapping);
        const selectedProfile = cardProfiles.find((p) => p.id === selectedProfileId);
        // The app's own reading, or Claude's if the app's doesn't add up to the statement's totals
        const read = await readStatement(data, mappings, selectedProfile);
        const parsed = read.parsed;
        if (!hasStatementDates(parsed)) {
          setStatus('error');
          setMessage('Couldn’t find this statement’s dates (its closing date and billing period), so it wasn’t added. Check it’s the statement PDF from your bank.');
          return;
        }

        // Check for duplicate finalized statement. Same card only: two cards can close on the same day, and
        // another card's statement (or its open cycle) is never this one's to refuse or replace
        const existingSnap = await getDocs(
          query(collection(db, 'households', householdId, 'statements'), where('statementDate', '==', parsed.statementDate))
        );
        const sameCard = existingSnap.docs.filter((d) => (d.data().cardProfileId ?? '') === (selectedProfileId ?? ''));
        // A month closed from purchase alerts alone isn't a statement yet: this PDF replaces it
        const replaceable = (data: { status?: string; closedWithoutStatement?: boolean }) =>
          data.status === 'in-progress' || data.closedWithoutStatement === true;
        const existingFinalized = sameCard.filter((d) => !replaceable(d.data()));
        if (existingFinalized.length > 0) {
          setStatus('error');
          setMessage('Statement already uploaded');
          return;
        }

        // Reconcile any in-progress statements for this period
        const [inProgressSnap, closedSnap] = await Promise.all([
          getDocs(query(collection(db, 'households', householdId, 'statements'), where('status', '==', 'in-progress'))),
          getDocs(query(collection(db, 'households', householdId, 'statements'), where('closedWithoutStatement', '==', true))),
        ]);
        const overlapping = [...inProgressSnap.docs, ...closedSnap.docs].filter((d) => {
          const data = d.data();
          if (selectedProfileId && data.cardProfileId !== selectedProfileId) return false;
          if (!selectedProfileId && data.cardProfileId) return false;
          const ipStart = data.periodStart;
          const ipEnd = data.periodEnd;
          if (!ipStart || !ipEnd) return false;
          return ipStart <= parsed.periodEnd && ipEnd >= parsed.periodStart;
        });

        let reconciledCount = 0;
        let live: LivePurchase[] = [];
        const inProgressIds = new Set([
          ...sameCard.filter((d) => replaceable(d.data())).map((d) => d.id),
          ...overlapping.map((d) => d.id),
        ]);

        if (inProgressIds.size > 0) {
          // Only the in-progress statements' transactions, not the whole history
          const inProgressTxns = await transactionsOfStatements(db, householdId, [...inProgressIds]);
          reconciledCount = inProgressTxns.length;
          // Purchases from alert emails, or added by hand or from a screenshot: match them to the statement
          // so fixes made meanwhile carry over
          live = inProgressTxns
            .map((d) => d.data())
            .filter((t) => LIVE_SOURCES.has(t.source) && typeof t.amount === 'number' && typeof t.transDate === 'string')
            .map((t) => ({
              transDate: t.transDate,
              amount: t.amount,
              description: String(t.description ?? ''),
              category: String(t.category ?? 'Other'),
              confirmed: t.confirmed === true,
              reimbursed: t.reimbursed === true,
              partialPayAmount: typeof t.partialPayAmount === 'number' ? t.partialPayAmount : undefined,
            }));
          await deleteAll(db, [
            ...inProgressTxns.map((d) => d.ref),
            ...[...inProgressIds].map((stmtId) => doc(db, 'households', householdId, 'statements', stmtId)),
          ]);
        }

        const stmtRef = await addDoc(collection(db, 'households', householdId, 'statements'), {
          filename: files[0].name,
          statementDate: parsed.statementDate,
          periodStart: parsed.periodStart,
          periodEnd: parsed.periodEnd,
          totalBalance: parsed.totalBalance,
          uploadedAt: Timestamp.now(),
          status: 'finalized',
          ...(selectedProfileId ? { cardProfileId: selectedProfileId } : {}),
        });

        const reconciled = reconcile(live, parsed.transactions.filter((t) => !isPayment(t)));
        const lines = reconciled.lines;
        const txnCol = collection(db, 'households', householdId, 'transactions');
        for (let i = 0; i < lines.length; i += 500) {
          const batch = writeBatch(db);
          const chunk = lines.slice(i, i + 500);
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
              source: 'pdf',
              ...(txn.reimbursed ? { reimbursed: true } : {}),
              ...(txn.partialPayAmount != null ? { partialPayAmount: txn.partialPayAmount } : {}),
              ...(selectedProfileId ? { cardProfileId: selectedProfileId } : {}),
            });
          }
          await batch.commit();
        }

        // The statement prints whose card each ending is: save it, so purchase alerts know too.
        // Endings already set in Settings are left alone.
        if (selectedProfile?.id && parsed.cardEndings) {
          const known = selectedProfile.alertEndings ?? {};
          const fresh = Object.entries(parsed.cardEndings).filter(([ending]) => !(ending in known));
          if (fresh.length) {
            await updateDoc(doc(db, 'households', householdId, 'cardProfiles', selectedProfile.id),
              Object.fromEntries(fresh.map(([ending, name]) => [`alertEndings.${ending}`, name])))
              .catch((err) => console.error('Failed to save card endings:', err));
          }
        }

        // Remember this card's totals wording, so the app's own reading can check it next time
        if (selectedProfile?.id && read.learnedLabels && !selectedProfile.totalsLabels) {
          await updateDoc(doc(db, 'households', householdId, 'cardProfiles', selectedProfile.id), { totalsLabels: read.learnedLabels })
            .catch((err) => console.error('Failed to save totals labels:', err));
        }

        // Did every line get picked up? Compared with the statement's own totals
        const check = read.check;
        const byClaude = read.readBy === 'claude' ? ' (read by Claude, because the usual reading couldn’t check itself)' : '';
        // Nothing to check the lines against (no totals found): stay on the result and say so
        const unchecked = read.unchecked ? ' Couldn’t find the statement’s totals to check them against, so look them over.' : '';

        setStatus('success');
        dialogs.notify(`Statement uploaded: ${lines.length} transactions`);
        if (live.length > 0 || !check.ok || read.unchecked) {
          // Show what changed against the month's alert purchases, or what doesn't add up; Done moves on
          setMessage(`${lines.length} transactions added${byClaude}.${unchecked}`);
          setRecon({ summary: live.length > 0 ? reconciled.summary : null, check, statementId: stmtRef.id });
          await fetchStatements();
        } else {
          const reconMsg = reconciledCount > 0 ? ` (reconciled ${reconciledCount} in-progress transactions)` : '';
          setMessage(`${lines.length} transactions imported${reconMsg}${byClaude}`);
          setTimeout(async () => {
            await fetchStatements();
            onUploaded(stmtRef.id);
          }, 800);
        }
      } catch (err) {
        console.error('Parse error:', err);
        setStatus('error');
        setMessage(err instanceof Error ? err.message : 'Failed to parse statement');
      }
    },
    [onUploaded, householdId, fetchStatements, selectedProfileId, cardProfiles, dialogs]
  );

  const removeStatement = async (id: string) => {
    const st = statements.find((x) => x.id === id);
    const live = st?.status === 'in-progress';
    const detail = !st
      ? 'This statement and all of its transactions will be permanently removed.'
      : live
        ? 'Every purchase added from alerts this cycle is deleted and won\'t come back. Only do this if they\'re wrong.'
        : (() => { const r = reconcileBillingPeriod(st.periodStart, st.periodEnd); return `"${st.filename}" (${formatPeriod(r.periodStart, r.periodEnd)}) and all of its transactions will be permanently removed.`; })();
    const ok = await dialogs.confirm({
      title: live ? 'Remove the in-progress statement?' : 'Remove statement',
      body: `${detail} This can’t be undone.`,
      confirmLabel: live ? 'Delete purchases' : 'Remove',
      destructive: true,
    });
    if (!ok) return;
    try {
      const txns = await transactionsOfStatements(db, householdId, [id]);
      await deleteAll(db, txns.map((d) => d.ref));
      await deleteDoc(doc(db, 'households', householdId, 'statements', id));
      await fetchStatements();
      onUploaded();
      dialogs.notify('Statement removed');
    } catch (err) {
      console.error('Delete statement error:', err);
      dialogs.notify('Couldn’t remove that statement. Try again.');
    }
  };

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'application/pdf': ['.pdf'] },
    maxFiles: 1,
    disabled: status === 'uploading',
  });

  const uploadModalCard = uploadModalCardId ? cardProfiles.find((p) => p.id === uploadModalCardId) : null;

  const openUploadModal = (profileId: string) => {
    setSelectedProfileId(profileId);
    setUploadModalCardId(profileId);
    setStatus('idle');
    setMessage('');
  };

  const closeUploadModal = () => {
    if (status === 'uploading') return;
    setUploadModalCardId(null);
    if (recon) {
      const id = recon.statementId;
      setRecon(null);
      onUploaded(id);
    }
  };

  return (
    <div className="upload-page">
      {onBack && <BackButton label="Dashboard" onClick={onBack} className="phone-only page-back" />}
      <RecheckStatement
        householdId={householdId}
        statement={recheckTarget}
        profile={recheckTarget?.cardProfileId ? cardProfiles.find((p) => p.id === recheckTarget.cardProfileId) : undefined}
        onClose={() => setRecheckTarget(null)}
        onChanged={() => { fetchStatements(); fetchCardProfiles(); onUploaded(); }}
      />
      {/* No page heading, like Dashboard and Transactions: the tab says where you are */}
      <h2 className="sr-only">Statements</h2>

      {!loaded ? (
        slow ? <div className="auth-loading"><StevieLoader /></div> : null
      ) : cardProfiles.length === 0 && statements.length === 0 ? (
        <EmptyState
          Icon={FileText}
          title="No statements yet"
          action={onSetUpCard && claude ? { label: 'Set up a card', onClick: onSetUpCard } : undefined}
        >
          Statements are filed by card. Set up a card first, then upload its statements here.
          {!claude && <> Setting one up {CLAUDE_OFF.charAt(0).toLowerCase() + CLAUDE_OFF.slice(1)}</>}
        </EmptyState>
      ) : (
        (() => {
          const byCard = new Map<string, StatementInfo[]>();
          const ungrouped: StatementInfo[] = [];
          // A statement whose card was removed goes under Other statements, where it can still be managed
          const cardIds = new Set(cardProfiles.map((p) => p.id));
          for (const s of statements) {
            if (s.cardProfileId && cardIds.has(s.cardProfileId)) {
              if (!byCard.has(s.cardProfileId)) byCard.set(s.cardProfileId, []);
              byCard.get(s.cardProfileId)!.push(s);
            } else {
              ungrouped.push(s);
            }
          }

          const renderYearGroups = (stmts: StatementInfo[], groupKey: string) => {
            const byYear = new Map<string, StatementInfo[]>();
            // The open statement (purchases still arriving from alerts) gets its own group at the top,
            // named like the dashboard's "Current statement", not by the year its cycle ends in
            const CURRENT = 'Current';
            for (const s of stmts) {
              const y = s.status === 'in-progress' ? CURRENT : spendingYear(s, monthBasis) || 'Unknown';
              if (!byYear.has(y)) byYear.set(y, []);
              byYear.get(y)!.push(s);
            }
            const years = Array.from(byYear.keys())
              .filter((y) => y !== CURRENT)
              .sort()
              .reverse();
            if (byYear.has(CURRENT)) years.unshift(CURRENT);
            const pastYears = years.filter((y) => y !== CURRENT);
            const focusYear = selectedYear && byYear.has(selectedYear) ? selectedYear : pastYears[0];
            return years.map((year) => {
              const key = `${groupKey}:${year}`;
              const expanded = yearToggles.get(key) ?? (year === focusYear || year === CURRENT);
              const closed = closedYears.includes(year);
              const yearStmts = byYear.get(year)!;
              return (
                <YearRows
                  key={key}
                  year={year}
                  closed={closed}
                  expanded={expanded}
                  count={yearStmts.length}
                  onToggle={() => setYearToggles((prev) => new Map(prev).set(key, !expanded))}
                >
                  {yearStmts.map((s) => {
                    const r = reconcileBillingPeriod(s.periodStart, s.periodEnd);
                    const inProgress = s.status === 'in-progress';
                    return (
                      <tr key={s.id} className={closed ? undefined : 'income-row'}>
                        {/* Phones read the date as the row's second line, so it says what the date is */}
                        <td className="stmt-cell-date">
                          <span className="stmt-date-word">{inProgress ? 'Closes ' : 'Closed '}</span>
                          {formatStmtDate(s.statementDate)}
                          {inProgress && <span className="stmt-date-word"> · In progress</span>}
                        </td>
                        <td className="stmt-cell-period">{formatPeriod(r.periodStart, r.periodEnd)}</td>
                        <td className={`stmt-cell-balance${inProgress ? ' is-empty' : ''}`}>{inProgress ? '–' : fmtMoney(s.totalBalance)}</td>
                        <td className="stmt-cell-file">
                          {inProgress ? (
                            <span className="stmt-in-progress" title="Purchases are added as alerts arrive. Upload this statement once it's out to check every line.">
                              <span className="live-cycle-dot" aria-hidden="true" />
                              In progress · <em>purchases still being added from alerts</em>
                            </span>
                          ) : s.closedWithoutStatement ? (
                            <span title="Closed from purchase alerts. Upload this statement from the card to check it against BMO's own totals.">
                              From purchase alerts · <em>upload the statement to check</em>
                            </span>
                          ) : s.filename}
                        </td>
                        <td className="actions-cell">
                          {closed ? (
                            <span className="txn-locked-icon" title={`${year} is closed`}><Lock size={13} /></span>
                          ) : (
                            <RowActions
                              title={formatPeriod(r.periodStart, r.periodEnd)}
                              actions={[{ label: 'Manage', onSelect: () => setManaging(s) }]}
                            >
                              <button type="button" className="btn btn-xs" onClick={() => setManaging(s)}>Manage</button>
                            </RowActions>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </YearRows>
              );
            });
          };

          const toggleGroup = (key: string) => {
            setCollapsedGroups((prev) => {
              const next = new Set(prev);
              if (next.has(key)) next.delete(key); else next.add(key);
              return next;
            });
          };

          return (
            <>
              {cardProfiles.map((profile) => {
                const stmts = byCard.get(profile.id!) || [];
                const isExpanded = !collapsedGroups.has(profile.id!);
                return (
                  <div key={profile.id} className="card-group">
                    <div className="card-group-head">
                    <button
                      type="button"
                      className="card-group-header"
                      onClick={() => toggleGroup(profile.id!)}
                      aria-expanded={isExpanded}
                    >
                      <span className="card-group-chevron" data-expanded={isExpanded}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="9 6 15 12 9 18" />
                        </svg>
                      </span>
                      <span className="card-group-label">{profile.cardLabel} ({profile.bankName})</span>
                      <span className="card-group-count">{stmts.length} statement{stmts.length !== 1 ? 's' : ''}</span>
                    </button>
                    {DEMO_LOCK ? (
                      <LockedButton reason={DEMO_LOCK.reading} className="btn btn-sm card-group-action">Upload</LockedButton>
                    ) : (
                    <button
                      type="button"
                      className="btn btn-sm card-group-action"
                      onClick={() => openUploadModal(profile.id!)}
                    >
                      Upload
                    </button>
                    )}
                    </div>
                    {isExpanded && (
                      <table className="statements-table">
                        <thead>
                          <tr><th>Date</th><th>Period</th><th>Balance</th><th>File</th><th></th></tr>
                        </thead>
                        <tbody>
                          {stmts.length === 0 ? (
                            <tr><td colSpan={5} className="empty-state">No statements yet. Upload one from {profile.cardLabel}.</td></tr>
                          ) : renderYearGroups(stmts, profile.id!)}
                        </tbody>
                      </table>
                    )}
                  </div>
                );
              })}
              {ungrouped.length > 0 && (
                <div className="card-group">
                  <button
                    type="button"
                    className="card-group-header"
                    onClick={() => toggleGroup('__general__')}
                    aria-expanded={!collapsedGroups.has('__general__')}
                  >
                    <span className="card-group-chevron" data-expanded={!collapsedGroups.has('__general__')}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="9 6 15 12 9 18" />
                      </svg>
                    </span>
                    <span className="card-group-label">Other statements</span>
                    <span className="card-group-count">{ungrouped.length} statement{ungrouped.length !== 1 ? 's' : ''}</span>
                  </button>
                  {!collapsedGroups.has('__general__') && (
                    <table className="statements-table">
                      <thead>
                        <tr><th>Date</th><th>Period</th><th>Balance</th><th>File</th><th></th></tr>
                      </thead>
                      <tbody>
                        {renderYearGroups(ungrouped, '__general__')}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </>
          );
        })()
      )}

      {(() => {
        const m = managing;
        const r = m ? reconcileBillingPeriod(m.periodStart, m.periodEnd) : null;
        const live = m?.status === 'in-progress';
        const canRecheck = m && !m.closedWithoutStatement && !live;
        const card = m?.cardProfileId ? cardProfiles.find((p) => p.id === m.cardProfileId) : undefined;
        return (
          <Modal
            open={m !== null}
            onClose={() => setManaging(null)}
            title={m && r ? formatPeriod(r.periodStart, r.periodEnd) : 'Statement'}
            description={m ? [card?.cardLabel, live ? 'In progress' : `Statement ${formatStmtDate(m.statementDate)}`].filter(Boolean).join(' · ') : ''}
          >
            {m && (
              <ModalBodyPanel>
                <dl className="modal-facts">
                  <div><dt>Balance</dt><dd className="money">{live ? '–' : fmtMoney(m.totalBalance)}</dd></div>
                  <div><dt>From</dt><dd>{live ? 'Purchase alerts, still being added' : m.closedWithoutStatement ? 'Purchase alerts' : m.filename}</dd></div>
                </dl>
                {canRecheck && <p className="modal-note">Re-check reads the PDF again and fixes anything missed. Your edits are kept.</p>}
              </ModalBodyPanel>
            )}
            <div className="edit-card-panel-actions">
              {m && (
                <DemoLock><button type="button" className="btn btn-remove" onClick={() => { setManaging(null); void removeStatement(m.id); }}>
                  Remove
                </button></DemoLock>
              )}
              <button type="button" className="btn" onClick={() => setManaging(null)}>Cancel</button>
              {canRecheck && (DEMO_LOCK ? (
                <LockedButton reason={DEMO_LOCK.reading} className="btn">Re-check</LockedButton>
              ) : (
                <button type="button" className="btn btn-save" onClick={() => { setManaging(null); setRecheckTarget(m); }}>Re-check</button>
              ))}
            </div>
          </Modal>
        );
      })()}

      <Modal
        open={uploadModalCardId !== null}
        onClose={closeUploadModal}
        title={uploadModalCard ? `Upload to ${uploadModalCard.cardLabel}` : 'Upload statement'}
        description="Drop or select a credit card statement PDF."
        closeOnBackdropClick={status !== 'uploading'}
        showCloseButton={status !== 'uploading'}
      >
        <ModalBodyPanel>
          <div
            {...getRootProps()}
            className={`dropzone upload-modal-dropzone ${isDragActive ? 'active' : ''} ${status}`}
          >
            <input {...getInputProps()} />
            {status === 'idle' && (
              <div className="dropzone-content">
                <div className="dropzone-icon">
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="17 8 12 3 7 8" />
                    <line x1="12" y1="3" x2="12" y2="15" />
                  </svg>
                </div>
                <p>{isDragActive ? 'Drop the PDF here...' : 'Drag & drop a PDF, or click to select'}</p>
              </div>
            )}
            {status === 'uploading' && (
              <div className="dropzone-content">
                <StevieLoader size="sm" label="Reading the statement…" />
                <p className="upload-filename">{fileName}</p>
              </div>
            )}
            {status === 'success' && (
              <div className="dropzone-content">
                <div className="upload-check">
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                </div>
                <p>{message}</p>
                {recon && !recon.check.ok && <TotalsWarning check={recon.check} />}
                {recon?.summary && <ReconSummary summary={recon.summary} />}
              </div>
            )}
            {status === 'error' && (
              <div className="dropzone-content">
                <p className="error-text">{message}</p>
                <p className="upload-retry">Click or drop to try again</p>
              </div>
            )}
          </div>
        </ModalBodyPanel>
        {status === 'success' ? (
          <div className="edit-card-panel-actions">
            <button type="button" className="btn btn-save" onClick={closeUploadModal}>Done</button>
          </div>
        ) : status !== 'uploading' && (
          <div className="edit-card-panel-actions">
            <button type="button" className="btn" onClick={closeUploadModal}>Cancel</button>
          </div>
        )}
      </Modal>
    </div>
  );
}

function YearRows({
  year,
  closed,
  expanded,
  count,
  onToggle,
  children,
}: {
  year: string;
  closed: boolean;
  expanded: boolean;
  count: number;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <>
      <tr className="stmt-year-row">
        <td colSpan={5}>
          <button type="button" className="stmt-year-toggle" onClick={onToggle} aria-expanded={expanded}>
            <span className="card-group-chevron" data-expanded={expanded}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="9 6 15 12 9 18" />
              </svg>
            </span>
            <span className="stmt-year-label">{year}</span>
            {closed && <span className="year-closed-badge"><Lock size={11} /> Closed</span>}
            <span className="stmt-year-count">{count} statement{count !== 1 ? 's' : ''}</span>
          </button>
        </td>
      </tr>
      {expanded && children}
    </>
  );
}

const money = (n: number) => `$${n.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** After a statement replaces the month's alert purchases: what matched and what changed. */
/** An amount that blurs with Blur amounts on */
const M = ({ n }: { n: number }) => <span className="money">{money(n)}</span>;

/** The lines found don't add up to the statement's totals: some were probably missed */
function TotalsWarning({ check }: { check: TotalsCheck }) {
  const parts: ReactNode[] = [];
  if (check.purchases && check.purchases.statement !== check.purchases.found) {
    parts.push(<>purchases come to <M n={check.purchases.statement} /> on the statement, <M n={check.purchases.found} /> here</>);
  }
  if (check.credits && check.credits.statement !== check.credits.found) {
    parts.push(<>payments and credits come to <M n={check.credits.statement} /> on the statement, <M n={check.credits.found} /> here</>);
  }
  return (
    <p className="totals-warning" role="alert">
      This doesn’t add up: {parts.map((p, i) => <span key={i}>{i > 0 && '; '}{p}</span>)}. Some lines may have been missed. Compare with your statement and add anything missing in Transactions.
    </p>
  );
}

function ReconSummary({ summary: s }: { summary: Reconciled<never>['summary'] }) {
  const rows: { mark: string; text: string; detail?: string[] }[] = [
    { mark: '\u2713', text: `${plural(s.matched, 'purchase')} matched what came in during the month` },
  ];
  if (s.changed.length) {
    rows.push({
      mark: '~',
      text: `${plural(s.changed.length, 'amount')} changed (tips, holds, exchange rates)`,
      detail: s.changed.slice(0, 4).map((c) => `${c.description}: ${money(c.from)} \u2192 ${money(c.to)}`),
    });
  }
  const only = [
    s.statementOnly.refunds ? plural(s.statementOnly.refunds, 'refund') : '',
    s.statementOnly.other ? `${plural(s.statementOnly.other, 'other charge')} (fees, interest, under $1)` : '',
  ].filter(Boolean);
  if (only.length) rows.push({ mark: '+', text: `Only on the statement: ${only.join(', ')}` });
  if (s.notCharged.length) {
    rows.push({
      mark: '\u2212',
      text: `${plural(s.notCharged.length, 'charge')} never went through`,
      detail: s.notCharged.slice(0, 4).map((c) => `${c.description}: ${money(c.amount)}`),
    });
  }
  if (s.kept) rows.push({ mark: '\u2713', text: `Your category fixes and reimbursements kept on ${s.kept}` });
  return (
    <ul className="recon-summary">
      {rows.map((r) => (
        <li key={r.text}>
          <span className="recon-mark" aria-hidden="true">{r.mark}</span>
          <span>
            {r.text}
            {r.detail && <span className="recon-detail money">{r.detail.join(' \u00b7 ')}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
