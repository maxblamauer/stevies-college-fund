import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isPayment } from '../lib/payments';
import type { ReactNode } from 'react';
import { useDropzone } from 'react-dropzone';
import { collection, addDoc, getDocs, deleteDoc, doc, query, where, writeBatch, Timestamp, orderBy, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import type { TotalsCheck } from '../lib/parser';
import { readStatement } from '../lib/readStatement';
import type { CategoryMapping } from '../lib/categorize';
import { reconcileBillingPeriod } from '../lib/statementPeriod';
import { Modal, ModalBodyPanel } from './ui/Modal';
import type { CardProfile } from '../types';
import { spendingYear, type MonthBasis } from '../lib/spendingMonth';
import { deleteAll, transactionsOfStatements } from '../lib/batchWrites';
import { reconcile, type LivePurchase, type Reconciled } from '../lib/reconcile';
import { Lock } from 'lucide-react';
import { RowActions } from './ui/RowActions';
import { RecheckStatement } from './RecheckStatement';
import { useDialogs } from './ui/dialogContext';

interface Props {
  /** Whether statements count in the month money was spent or the month the bill is paid */
  monthBasis: MonthBasis;
  onUploaded: (newStatementId?: string) => void;
  householdId: string;
  closedYears: string[];
  /** '' = all years; decides which year group starts expanded */
  selectedYear: string;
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

export function Upload({ onUploaded, householdId, closedYears, selectedYear, monthBasis }: Props) {
  const dialogs = useDialogs();
  const [status, setStatus] = useState<'idle' | 'uploading' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');
  // What changed against the purchases that came in from alerts, shown until Done
  const [recon, setRecon] = useState<{ summary: Reconciled<never>['summary'] | null; check: TotalsCheck; statementId: string } | null>(null);
  const [fileName, setFileName] = useState('');
  const [statements, setStatements] = useState<StatementInfo[]>([]);
  const [cardProfiles, setCardProfiles] = useState<CardProfile[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState('');
  // Re-check: read an uploaded statement's PDF again with today's parser
  const [recheckTarget, setRecheckTarget] = useState<StatementInfo | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  /** The statement whose Manage dialog is open: Re-check and Remove live there */
  const [managing, setManaging] = useState<StatementInfo | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [expandedUploadGroups, setExpandedUploadGroups] = useState<Set<string>>(new Set());
  const [uploadModalCardId, setUploadModalCardId] = useState<string | null>(null);
  const uploadAccordionInitForHouseholdRef = useRef<string | null>(null);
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
    fetchStatements();
    fetchCardProfiles();
  }, [fetchStatements, fetchCardProfiles]);

  useEffect(() => {
    uploadAccordionInitForHouseholdRef.current = null;
    setExpandedUploadGroups(new Set());
  }, [householdId]);

  useEffect(() => {
    if (cardProfiles.length === 0) return;
    if (uploadAccordionInitForHouseholdRef.current !== householdId) {
      uploadAccordionInitForHouseholdRef.current = householdId;
      const next = new Set<string>(cardProfiles.map((p) => p.id!).filter(Boolean));
      if (statements.some((s) => !s.cardProfileId)) next.add('__general__');
      setExpandedUploadGroups(next);
      return;
    }
    setExpandedUploadGroups((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const p of cardProfiles) {
        if (p.id && !next.has(p.id)) { next.add(p.id); changed = true; }
      }
      if (statements.some((s) => !s.cardProfileId) && !next.has('__general__')) {
        next.add('__general__'); changed = true;
      }
      return changed ? next : prev;
    });
  }, [householdId, cardProfiles, statements]);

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

        // Check for duplicate finalized statement
        const existingSnap = await getDocs(
          query(collection(db, 'households', householdId, 'statements'), where('statementDate', '==', parsed.statementDate))
        );
        // A month closed from purchase alerts alone isn't a statement yet: this PDF replaces it
        const replaceable = (data: { status?: string; closedWithoutStatement?: boolean }) =>
          data.status === 'in-progress' || data.closedWithoutStatement === true;
        const existingFinalized = existingSnap.docs.filter((d) => !replaceable(d.data()));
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
          ...existingSnap.docs.filter((d) => replaceable(d.data())).map((d) => d.id),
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
        const byClaude = read.readBy === 'claude' ? ' (read by Claude, because the usual reading missed some)' : '';

        setStatus('success');
        dialogs.notify(`Statement uploaded: ${lines.length} transactions`);
        if (live.length > 0 || !check.ok) {
          // Show what changed against the month's alert purchases, or what doesn't add up; Done moves on
          setMessage(`${lines.length} transactions added${byClaude}`);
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

  const deletingLive = statements.find((x) => x.id === deleteTargetId)?.status === 'in-progress';
  const deleteDetailLine = useMemo(() => {
    if (!deleteTargetId) return '';
    const s = statements.find((x) => x.id === deleteTargetId);
    if (!s) return 'This statement and all of its transactions will be permanently removed.';
    if (s.status === 'in-progress') {
      return 'Every purchase added from alerts this cycle is deleted and won\'t come back. Only do this if they\'re wrong.';
    }
    const r = reconcileBillingPeriod(s.periodStart, s.periodEnd);
    return `"${s.filename}" (${formatPeriod(r.periodStart, r.periodEnd)}) and all of its transactions will be permanently removed.`;
  }, [deleteTargetId, statements]);

  const confirmDeleteStatement = async () => {
    if (!deleteTargetId) return;
    setDeleteBusy(true);
    try {
      const id = deleteTargetId;
      const txns = await transactionsOfStatements(db, householdId, [id]);
      await deleteAll(db, txns.map((d) => d.ref));
      await deleteDoc(doc(db, 'households', householdId, 'statements', id));
      setDeleteTargetId(null);
      await fetchStatements();
      onUploaded();
      dialogs.notify('Statement removed');
    } catch (err) {
      console.error('Delete statement error:', err);
      dialogs.notify('Couldn’t remove that statement. Try again.');
    } finally {
      setDeleteBusy(false);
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
      <RecheckStatement
        householdId={householdId}
        statement={recheckTarget}
        profile={recheckTarget?.cardProfileId ? cardProfiles.find((p) => p.id === recheckTarget.cardProfileId) : undefined}
        onClose={() => setRecheckTarget(null)}
        onChanged={() => { fetchStatements(); fetchCardProfiles(); onUploaded(); }}
      />
      {/* No page heading, like Dashboard and Transactions: the tab says where you are */}
      <h2 className="sr-only">Statements</h2>

      {cardProfiles.length === 0 ? (
        <p className="empty-state">No cards set up yet. Add a card from the Settings tab to start uploading statements.</p>
      ) : (
        (() => {
          const byCard = new Map<string, StatementInfo[]>();
          const ungrouped: StatementInfo[] = [];
          for (const s of statements) {
            if (s.cardProfileId) {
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
                      <tr key={s.id} className={closed ? undefined : 'income-row'} onClick={closed ? undefined : (ev) => { if (!(ev.target as HTMLElement).closest('button')) setManaging(s); }}>
                        <td className="stmt-cell-date">{formatStmtDate(s.statementDate)}</td>
                        <td className="stmt-cell-period">{formatPeriod(r.periodStart, r.periodEnd)}</td>
                        <td className="stmt-cell-balance">{inProgress ? '–' : fmtMoney(s.totalBalance)}</td>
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
                        <td className="mapping-cell-actions">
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
            setExpandedUploadGroups((prev) => {
              const next = new Set(prev);
              if (next.has(key)) next.delete(key); else next.add(key);
              return next;
            });
          };

          return (
            <>
              {cardProfiles.map((profile) => {
                const stmts = byCard.get(profile.id!) || [];
                const isExpanded = expandedUploadGroups.has(profile.id!);
                return (
                  <div key={profile.id} className="mappings-card-group">
                    <div className="mappings-card-group-head">
                    <button
                      type="button"
                      className="mappings-card-group-header"
                      onClick={() => toggleGroup(profile.id!)}
                      aria-expanded={isExpanded}
                    >
                      <span className="mappings-card-group-chevron" data-expanded={isExpanded}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="9 6 15 12 9 18" />
                        </svg>
                      </span>
                      <span className="mappings-card-group-label">{profile.cardLabel} ({profile.bankName})</span>
                      <span className="mappings-card-group-count">{stmts.length} statement{stmts.length !== 1 ? 's' : ''}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm mappings-card-group-action"
                      onClick={() => openUploadModal(profile.id!)}
                    >
                      Upload
                    </button>
                    </div>
                    {isExpanded && (
                      <table className="statements-table">
                        <thead>
                          <tr><th>Date</th><th>Period</th><th>Balance</th><th>File</th><th></th></tr>
                        </thead>
                        <tbody>
                          {renderYearGroups(stmts, profile.id!)}
                        </tbody>
                      </table>
                    )}
                  </div>
                );
              })}
              {ungrouped.length > 0 && (
                <div className="mappings-card-group">
                  <button
                    type="button"
                    className="mappings-card-group-header"
                    onClick={() => toggleGroup('__general__')}
                    aria-expanded={expandedUploadGroups.has('__general__')}
                  >
                    <span className="mappings-card-group-chevron" data-expanded={expandedUploadGroups.has('__general__')}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="9 6 15 12 9 18" />
                      </svg>
                    </span>
                    <span className="mappings-card-group-label">Other Statements</span>
                    <span className="mappings-card-group-count">{ungrouped.length} statement{ungrouped.length !== 1 ? 's' : ''}</span>
                  </button>
                  {expandedUploadGroups.has('__general__') && (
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
                <button type="button" className="btn pay-remove edit-card-panel-remove" onClick={() => { setManaging(null); setDeleteTargetId(m.id); }}>
                  Remove
                </button>
              )}
              <button type="button" className="btn" onClick={() => setManaging(null)}>Cancel</button>
              {canRecheck && (
                <button type="button" className="btn btn-save" onClick={() => { setManaging(null); setRecheckTarget(m); }}>Re-check</button>
              )}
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
                <div className="upload-spinner" />
                <p className="upload-filename">{fileName}</p>
                <p>Parsing and categorizing transactions...</p>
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

      <Modal
        open={deleteTargetId !== null}
        onClose={() => !deleteBusy && setDeleteTargetId(null)}
        title={deletingLive ? 'Remove the in-progress statement?' : 'Remove statement'}
        description="This can't be undone."
        closeOnBackdropClick={!deleteBusy}
        showCloseButton={!deleteBusy}
      >
        <ModalBodyPanel>
          <p className="modal-confirm-detail">{deleteDetailLine}</p>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          <button type="button" className="btn" disabled={deleteBusy} onClick={() => setDeleteTargetId(null)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-destructive"
            disabled={deleteBusy}
            onClick={() => void confirmDeleteStatement()}
          >
            {deleteBusy ? 'Deleting…' : deletingLive ? 'Delete purchases' : 'Remove'}
          </button>
        </div>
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
            <span className="mappings-card-group-chevron" data-expanded={expanded}>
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
