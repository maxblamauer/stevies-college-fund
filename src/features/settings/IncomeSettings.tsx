import { DemoLock, LockedButton } from '../../components/ui/Locked';
import { DEMO_LOCK } from '../../lib/locks';
import { useCallback, useEffect, useState } from 'react';
import { collection, getDocs, deleteDoc, doc, orderBy, query, addDoc, updateDoc, deleteField } from 'firebase/firestore';
import { db } from '../../firebase';
import type { IncomeSource } from '../../types';
import {
  FREQUENCY_LABELS, historyStartMonth, sortChanges, typedAmountInMonth, sortStubs, type IncomeChange, type PayFrequency, type Paystub, type TypedJob,
} from '../../../functions/src/payroll';
import { todayIso } from '../../lib/cycle';
import { incomeInMonth, thisMonth } from '../../lib/fixedExpenses';
import { hasHistory, segmentOn, typedRows } from '../../lib/payHistory';
import { payDay, payMoney } from '../../lib/paystub';
import { useDialogs } from '../../components/ui/dialogContext';
import { Modal, ModalBodyPanel } from '../../components/ui/Modal';
import { MonthInput } from '../../components/ui/MonthInput';
import { RowActions } from '../../components/ui/RowActions';
import { SectionHead } from '../../components/ui/SectionHead';
import { IncomeChangeModal } from './IncomeChangeModal';
import { PayPanel } from './PayPanel';
import { PaystubUpload } from './PaystubUpload';
import { useClaudeAccess } from '../../lib/claudeAccess';
import { type SettingsProps } from './shared';

/** The month before a 'YYYY-MM' month */
function prevMonth(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** One typed-in monthly amount in the editor, with where it was earned (all optional) */
interface IncomeRow { key: string; from: string; amount: string; employer: string; role: string; frequency: PayFrequency | ''; salary: string }

const blankRow = (from: string): IncomeRow => ({ key: crypto.randomUUID(), from, amount: '', employer: '', role: '', frequency: '', salary: '' });

/** The job details as saved, or nothing when none were filled in */
function rowJob(r: IncomeRow): TypedJob | undefined {
  const job: TypedJob = {
    ...(r.employer.trim() ? { employer: r.employer.trim().slice(0, 80) } : {}),
    ...(r.role.trim() ? { role: r.role.trim().slice(0, 80) } : {}),
    ...(r.frequency ? { frequency: r.frequency } : {}),
    ...(Number(r.salary) > 0 ? { salary: Number(r.salary) } : {}),
  };
  return Object.keys(job).length ? job : undefined;
}

function monthName(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-CA', { month: 'short', year: 'numeric' });
}

/** Settings › Income: each person's take-home pay, paystubs and pay history. */
export function IncomeSettings({ householdId }: SettingsProps) {
  const claude = useClaudeAccess(householdId);
  const dialogs = useDialogs();
  // A saved paystub's role and job start, edited without uploading it again
  const [stubEdit, setStubEdit] = useState<{ sourceId: string; stub: Paystub; role: string; jobStart: string; error: string } | null>(null);

  const [incomeSources, setIncomeSources] = useState<(IncomeSource & { id: string })[]>([]);
  const [editingIncomeId, setEditingIncomeId] = useState<string | null>(null);
  const [incomePerson, setIncomePerson] = useState('');
  // The typed-in monthly amounts as a timeline, oldest first: each from its month until the next one starts.
  // The first has no month: it covers everything before the second.
  const [incomeRows, setIncomeRows] = useState<IncomeRow[]>([]);
  const [incomeSince, setIncomeSince] = useState('');
  const [incomeError, setIncomeError] = useState('');
  const [addingIncome, setAddingIncome] = useState(false);
  // Uploading a paystub: undefined when closed, null for someone not listed yet, else their income's id
  const [paystubFor, setPaystubFor] = useState<string | null | undefined>(undefined);
  const [memberNames, setMemberNames] = useState<string[]>([]);
  const [incomeStubs, setIncomeStubs] = useState<NonNullable<IncomeSource['paystubs']>>([]);
  const [incomeChanges, setIncomeChanges] = useState<NonNullable<IncomeSource['changes']>>([]);
  // Recording a raise, new job or job ending for this income's id
  const [changeFor, setChangeFor] = useState<string | null>(null);
  // From the pay panel: the kind picked from its Add menu, or the change being edited
  const [changeKind, setChangeKind] = useState<IncomeChange['kind'] | undefined>(undefined);
  const [changeInitial, setChangeInitial] = useState<IncomeChange | undefined>(undefined);
  // The person whose pay timeline is open; it hides while one of its forms is open, then comes back
  const [panelFor, setPanelFor] = useState<string | null>(null);
  // The empty row waits for the first read, so it doesn't flash before the rows arrive
  const [incomeLoaded, setIncomeLoaded] = useState(false);
  const fetchIncomeSources = useCallback(async () => {
    try {
      const snap = await getDocs(
        query(collection(db, 'households', householdId, 'incomeSources'), orderBy('person'))
      );
      setIncomeSources(snap.docs.map((d) => ({ id: d.id, ...d.data() } as IncomeSource & { id: string })));
    } catch {
      setIncomeSources([]);
    } finally {
      setIncomeLoaded(true);
    }
  }, [householdId]);

  // The household's people, offered when uploading a paystub for someone not listed yet
  const fetchMemberNames = useCallback(async () => {
    try {
      const snap = await getDocs(collection(db, 'households', householdId, 'members'));
      setMemberNames(snap.docs.map((d) => d.get('name')).filter((n): n is string => typeof n === 'string' && n.trim() !== ''));
    } catch {
      setMemberNames([]);
    }
  }, [householdId]);
  useEffect(() => {
    // Loading from Firestore: the state is set once the reads come back, not during the effect
    fetchIncomeSources();
    fetchMemberNames();
  }, [fetchIncomeSources, fetchMemberNames]);

  const undoChange = async (inc: IncomeSource & { id: string }, changeId: string, text: string) => {
    if (!await dialogs.confirm({ title: 'Undo this change?', body: `${text}. It comes off ${inc.person}’s history.`, confirmLabel: 'Undo', destructive: true })) return;
    try {
      await updateDoc(doc(db, 'households', householdId, 'incomeSources', inc.id), {
        changes: (inc.changes ?? []).filter((c) => c.id !== changeId),
      });
      fetchIncomeSources();
      dialogs.notify('Change undone');
    } catch (err) {
      console.error('Undo change error:', err);
      dialogs.notify('Couldn’t undo that. Try again.');
    }
  };

  const removeIncome = async (id: string) => {
    const inc = incomeSources.find((x) => x.id === id);
    const body = inc ? `${inc.person}’s income will be removed.` : 'This income will be removed.';
    if (!await dialogs.confirm({ title: 'Remove income?', body, confirmLabel: 'Remove', destructive: true })) return;
    try {
      await deleteDoc(doc(db, 'households', householdId, 'incomeSources', id));
      setPanelFor(null);
      fetchIncomeSources();
      dialogs.notify(`${inc?.person ?? 'That'}’s income removed`);
    } catch (err) {
      console.error('Remove error:', err);
      dialogs.notify('Couldn’t remove that. Try again.');
    }
  };

  const saveStubEdit = async () => {
    if (!stubEdit) return;
    const inc = incomeSources.find((x) => x.id === stubEdit.sourceId);
    if (!inc) { setStubEdit(null); return; }
    const { stub } = stubEdit;
    const role = stubEdit.role.trim().slice(0, 80);
    const jobStart = /^\d{4}-\d{2}-\d{2}$/.test(stubEdit.jobStart) ? stubEdit.jobStart : '';
    const earliest = (inc.paystubs ?? []).filter((x) => (x.employer ?? '').trim().toLowerCase() === (stub.employer ?? '').trim().toLowerCase())
      .map((x) => x.payDate).sort()[0] ?? stub.payDate;
    if (jobStart && jobStart > earliest) { setStubEdit({ ...stubEdit, error: `The job started on or before the first paystub from it (${payDay(earliest)}).` }); return; }
    // One start date per job: it's kept on this paystub, and the engine counts it from the employer's first one
    const who = (x: Paystub) => (x.employer ?? '').trim().toLowerCase();
    const paystubs = (inc.paystubs ?? []).map((s) => {
      if (s.id !== stub.id) {
        if (!s.jobStart || who(s) !== who(stub)) return s;
        const other: Paystub = { ...s };
        delete other.jobStart;
        return other;
      }
      const next: Paystub = { ...s };
      delete next.role;
      delete next.jobStart;
      return { ...next, ...(role ? { role } : {}), ...(jobStart ? { jobStart } : {}) };
    });
    try {
      await updateDoc(doc(db, 'households', householdId, 'incomeSources', inc.id), { paystubs });
      setStubEdit(null);
      fetchIncomeSources();
      dialogs.notify('Paystub saved');
    } catch (err) {
      console.error('Save paystub error:', err);
      setStubEdit({ ...stubEdit, error: err instanceof Error ? err.message : 'Could not save.' });
    }
  };

  const openAddIncome = () => {
    setAddingIncome(true);
    setEditingIncomeId(null);
    setIncomePerson('');
    setIncomeRows([blankRow('')]);
    setIncomeSince('');
    setIncomeStubs([]);
    setIncomeChanges([]);
    setIncomeError('');
  };

  const openEditIncome = (inc: IncomeSource & { id: string }) => {
    setAddingIncome(false);
    setEditingIncomeId(inc.id);
    setIncomePerson(inc.person);
    // Stored as earlier amounts, each until a month, then today's: as rows, each from the month after the one before.
    // Amounts the paystubs have taken over are dropped (and saved that way).
    setIncomeRows(typedRows(inc).map((r) => ({
      ...blankRow(r.from ?? ''), amount: String(r.amount),
      employer: r.job?.employer ?? '', role: r.job?.role ?? '', frequency: r.job?.frequency ?? '', salary: r.job?.salary ? String(r.job.salary) : '',
    })));
    setIncomeSince(inc.since ?? '');
    setIncomeStubs(sortStubs(inc.paystubs ?? []));
    setIncomeChanges(sortChanges(inc.changes ?? []));
    setIncomeError('');
  };

  const closeIncomeModal = () => {
    setAddingIncome(false);
    setEditingIncomeId(null);
    setIncomeError('');
  };

  const incomeStart = historyStartMonth({ paystubs: incomeStubs, changes: incomeChanges });

  const saveIncome = async () => {
    const person = incomePerson.trim();
    if (!person) { setIncomeError('Name is required.'); return; }
    // Every amount is at the first one's company and pay frequency; only the yearly pay can change
    const first = incomeRows[0];
    const rows = incomeRows.map((r) => ({ from: r.from, amount: parseFloat(r.amount), job: rowJob({ ...r, employer: first.employer, role: first.role, frequency: first.frequency }) }));
    if (incomeRows.some((r) => r.salary.trim() && !(Number(r.salary) > 0))) { setIncomeError('Yearly pay must be above 0, or left empty.'); return; }
    if (rows.some((r) => !r.amount || r.amount <= 0)) { setIncomeError('Each amount needs a monthly take-home above 0.'); return; }
    if (rows.slice(1).some((r) => !/^\d{4}-\d{2}$/.test(r.from))) { setIncomeError('Pick the month each new amount starts.'); return; }
    if (rows.slice(1).some((r, i) => i > 0 && r.from <= rows[i].from)) {
      setIncomeError('Each amount has to start after the one above it.');
      return;
    }
    const since = /^\d{4}-\d{2}-\d{2}$/.test(incomeSince) ? incomeSince : '';
    if (since && rows.length > 1 && since.slice(0, 7) >= rows[1].from) {
      setIncomeError('The start date has to come before the next amount starts.');
      return;
    }
    if (since && incomeStart && since.slice(0, 7) >= incomeStart) {
      setIncomeError(`The start date has to be before ${monthName(incomeStart)}, when the paystubs take over.`);
      return;
    }
    if (incomeStart && rows.length > 1 && rows.at(-1)!.from >= incomeStart) {
      setIncomeError(`From ${monthName(incomeStart)} on, income comes from the pay history. Pick an earlier month, or record a change instead.`);
      return;
    }
    // Back to how it's stored: each amount until the month before the next starts, and the last as today's
    const earlier = rows.slice(0, -1).map((r, i) => ({ amount: r.amount, until: prevMonth(rows[i + 1].from), ...(r.job ? { job: r.job } : {}) }));
    const amount = rows.at(-1)!.amount;
    const job = rows.at(-1)!.job;
    setIncomeError('');

    try {
      if (editingIncomeId) {
        // Only the typed amounts: the name stays, and paystubs and changes are kept as they are
        await updateDoc(doc(db, 'households', householdId, 'incomeSources', editingIncomeId), { amount, earlier, job: job ?? deleteField(), since: since || deleteField() });
      } else {
        const data: Omit<IncomeSource, 'id'> = { person, amount, earlier, ...(job ? { job } : {}), ...(since ? { since } : {}) };
        await addDoc(collection(db, 'households', householdId, 'incomeSources'), data);
      }
      dialogs.notify(editingIncomeId ? `${person}’s income saved` : `${person}’s income added`);
      closeIncomeModal();
      fetchIncomeSources();
    } catch (err) {
      console.error('Save income error:', err);
      setIncomeError(err instanceof Error ? err.message : 'Could not save.');
    }
  };

  return (
    <>
          {/* Income Section */}
          <SectionHead
            title="Income"
            hint={claude
              ? "Take-home income per person, for the surplus on the dashboard. Upload a paystub to work it out cheque by cheque, with CPP and EI stopping once they're maxed out."
              : 'Take-home income per person, for the surplus on the dashboard.'}
            action={
              <div className="section-head-action income-head-actions">
                {claude && (DEMO_LOCK ? (
                  <LockedButton reason={DEMO_LOCK.reading}>Upload paystub</LockedButton>
                ) : (
                  <button type="button" className="btn btn-sm" onClick={() => setPaystubFor(null)}>
                    Upload paystub
                  </button>
                ))}
                <button type="button" className="btn btn-sm" onClick={openAddIncome}>
                  Add income
                </button>
              </div>
            }
          />

          <div className="table-wrapper">
            <table className="data-table income-table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th className="amount-col">Monthly income</th>
                  <th>Employer</th>
                  <th>Role</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {incomeSources.map((inc) => (
                  <tr key={inc.id} className="income-row">
                    <td className="primary-cell">
                      <strong className="income-person">{inc.person}</strong>
                    </td>
                    <td className="meta-cell income-cell amount-cell"><IncomeAmount inc={inc} /></td>
                    <td className="meta2-cell income-job-cell"><IncomeJob inc={inc} part="employer" /></td>
                    <td className="meta3-cell income-role-cell"><IncomeJob inc={inc} part="role" /></td>
                    <td className="actions-cell">
                      <RowActions title={inc.person} actions={[{ label: 'Open pay history', onSelect: () => setPanelFor(inc.id) }]}>
                        <button type="button" className="btn btn-xs" onClick={() => setPanelFor(inc.id)}>Open</button>
                      </RowActions>
                    </td>
                  </tr>
                ))}
                {incomeLoaded && incomeSources.length === 0 && (
                  <tr>
                    <td colSpan={5} className="empty-state" style={{ padding: '20px 14px', borderBottom: 'none' }}>
                      No income sources yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
      <Modal
        open={addingIncome || editingIncomeId !== null}
        onClose={closeIncomeModal}
        title={editingIncomeId ? `${incomePerson}’s income` : 'Add income'}
        description={incomeStart
          ? `Pay before ${monthName(incomeStart)}, when the paystubs start.${claude ? ' Have a paystub from that time? Upload it instead from Add.' : ''}`
          : 'Monthly take-home pay. If it changed, add when the new amount started.'}
      >
        <ModalBodyPanel>
          <div className="edit-card-panel-fields">
            {!editingIncomeId && (
              <label className="edit-card-field">
                <span className="edit-card-field-label">Person</span>
                <input
                  type="text"
                  className="text-input"
                  placeholder="e.g. Alex, Sam"
                  value={incomePerson}
                  onChange={(e) => setIncomePerson(e.target.value)}
                />
              </label>
            )}
            <div className="income-timeline" role="group" aria-label="Monthly take-home">
              {incomeRows.map((r, i) => {
                const set = (patch: Partial<IncomeRow>) => setIncomeRows((xs) => xs.map((x) => (x.key === r.key ? { ...x, ...patch } : x)));
                return (
                  <div key={r.key} className="income-amount-card">
                    {incomeRows.length > 1 && (
                      <div className="income-amount-card-head">
                        <span>{i === 0 ? 'First' : `Pay change ${i}`}</span>
                        <button
                          type="button"
                          className="pay-link income-amount-remove"
                          onClick={() => setIncomeRows((xs) => xs.filter((x) => x.key !== r.key)
                            .map((x, j) => (j === 0 ? { ...x, from: '', employer: xs[0].employer, frequency: xs[0].frequency } : x)))}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                    <div className="income-amount-grid">
                      <label className="edit-card-field">
                        <span className="edit-card-field-label">{i === 0 ? 'Started (optional)' : 'Starting'}</span>
                        {i === 0 ? (
                          <input
                            type="date"
                            className="text-input"
                            value={incomeSince}
                            max={incomeStart ? `${prevMonth(incomeStart)}-28` : undefined}
                            onChange={(ev) => setIncomeSince(ev.target.value)}
                          />
                        ) : (
                          <MonthInput label="Starting" value={r.from} onChange={(v) => set({ from: v })} />
                        )}
                      </label>
                      <label className="edit-card-field">
                        <span className="edit-card-field-label">Monthly take-home</span>
                        <input
                          type="number"
                          className="text-input money"
                          placeholder="0.00"
                          min="0"
                          step="0.01"
                          value={r.amount}
                          onChange={(ev) => set({ amount: ev.target.value })}
                        />
                      </label>
                      {/* The company and how often they're paid come from the first amount; a change is a new month and amount */}
                      {i === 0 && (<>
                      <label className="edit-card-field">
                        <span className="edit-card-field-label">Employer (optional)</span>
                        <input
                          type="text"
                          className="text-input"
                          placeholder="e.g. Northwind"
                          maxLength={80}
                          value={r.employer}
                          onChange={(ev) => set({ employer: ev.target.value })}
                        />
                      </label>
                      <label className="edit-card-field">
                        <span className="edit-card-field-label">Role (optional)</span>
                        <input
                          type="text"
                          className="text-input"
                          placeholder="e.g. Analyst"
                          maxLength={80}
                          value={r.role}
                          onChange={(ev) => set({ role: ev.target.value })}
                        />
                      </label>
                      <label className="edit-card-field">
                        <span className="edit-card-field-label">How often paid (optional)</span>
                        <select
                          className={`text-input${r.frequency ? '' : ' is-placeholder'}`}
                          value={r.frequency}
                          onChange={(ev) => set({ frequency: ev.target.value as PayFrequency | '' })}
                        >
                          <option value="">Choose…</option>
                          {(Object.keys(FREQUENCY_LABELS) as PayFrequency[]).map((f) => <option key={f} value={f}>{FREQUENCY_LABELS[f]}</option>)}
                        </select>
                      </label>
                      </>)}
                      <label className="edit-card-field">
                        <span className="edit-card-field-label">{i === 0 ? 'Yearly pay (optional)' : 'New yearly pay (optional)'}</span>
                        <input
                          type="number"
                          className="text-input money"
                          placeholder="Before deductions"
                          min="0"
                          step="100"
                          value={r.salary}
                          onChange={(ev) => set({ salary: ev.target.value })}
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
              <button
                type="button"
                className="btn btn-xs income-earlier-add"
                title="A raise: when it started and the new amount. The company and how often you're paid stay as above."
                onClick={() => setIncomeRows((xs) => [...xs, blankRow(incomeStart ? '' : thisMonth())])}
              >
                Add a pay change
              </button>
            </div>
          </div>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          <button type="button" className="btn" onClick={closeIncomeModal}>Cancel</button>
          <DemoLock><button type="button" className="btn btn-save" onClick={() => void saveIncome()}>
            {editingIncomeId ? 'Save' : 'Add income'}
          </button></DemoLock>
        </div>
        {incomeError && (
          <p className="login-error household-inline-error edit-card-panel-error">{incomeError}</p>
        )}
      </Modal>

      {stubEdit && (
        <Modal
          open
          onClose={() => setStubEdit(null)}
          title={`Paystub, ${payDay(stubEdit.stub.payDate)}`}
          description="Nothing else on it changes. A role carries on to later paystubs and raises at the same employer."
        >
          <ModalBodyPanel>
            <div className="edit-card-panel-fields">
              <label className="edit-card-field">
                <span className="edit-card-field-label">Role (optional)</span>
                <input
                  type="text"
                  className="text-input"
                  placeholder="e.g. Senior Developer"
                  maxLength={80}
                  value={stubEdit.role}
                  onChange={(ev) => setStubEdit({ ...stubEdit, role: ev.target.value })}
                />
              </label>
              <label className="edit-card-field">
                <span className="edit-card-field-label">Job started (optional)</span>
                <input
                  type="date"
                  className="text-input"
                  max={stubEdit.stub.payDate}
                  value={stubEdit.jobStart}
                  onChange={(ev) => setStubEdit({ ...stubEdit, jobStart: ev.target.value })}
                />
                <span className="edit-card-field-hint">When this job began. Pay from then until the first paystub from it counts at that paystub’s pay.</span>
              </label>
            </div>
          </ModalBodyPanel>
          <div className="edit-card-panel-actions">
            <button type="button" className="btn" onClick={() => setStubEdit(null)}>Cancel</button>
            <DemoLock><button type="button" className="btn btn-save" onClick={() => void saveStubEdit()}>Save</button></DemoLock>
          </div>
          {stubEdit.error && <p className="login-error household-inline-error edit-card-panel-error">{stubEdit.error}</p>}
        </Modal>
      )}
      {panelFor && !changeFor && paystubFor === undefined && editingIncomeId === null && !stubEdit && incomeSources.find((s) => s.id === panelFor) && (
        <PayPanel
          inc={incomeSources.find((s) => s.id === panelFor)!}
          onClose={() => setPanelFor(null)}
          onUploadPaystub={claude ? () => (DEMO_LOCK ? dialogs.notify(DEMO_LOCK.reading) : setPaystubFor(panelFor)) : undefined}
          onEditStub={(shown) => {
            // The panel's copy has the job start moved to the employer's first paystub; edit the one as saved
            const inc = incomeSources.find((x) => x.id === panelFor)!;
            const who = (x: Paystub) => (x.employer ?? '').trim().toLowerCase();
            const stub = (inc.paystubs ?? []).find((x) => x.id === shown.id) ?? shown;
            const jobStart = (inc.paystubs ?? []).filter((x) => who(x) === who(stub) && x.jobStart).map((x) => x.jobStart!).sort()[0] ?? '';
            setStubEdit({ sourceId: panelFor, stub, role: stub.role ?? '', jobStart, error: '' });
          }}
          onChange={(kind, initial) => { setChangeKind(kind); setChangeInitial(initial); setChangeFor(panelFor); }}
          onUndo={(change, text) => void undoChange(incomeSources.find((s) => s.id === panelFor)!, change.id, text)}
          onEditAmounts={() => openEditIncome(incomeSources.find((s) => s.id === panelFor)!)}
          onRemove={() => void removeIncome(panelFor)}
        />
      )}
      {changeFor && incomeSources.find((s) => s.id === changeFor) && (
        <IncomeChangeModal
          householdId={householdId}
          source={incomeSources.find((s) => s.id === changeFor)!}
          initial={changeInitial}
          initialKind={changeKind}
          onClose={() => { setChangeFor(null); setChangeKind(undefined); setChangeInitial(undefined); }}
          onSaved={() => { void fetchIncomeSources(); dialogs.notify('Pay change saved'); }}
        />
      )}
      {paystubFor !== undefined && (
        <PaystubUpload
          open
          onClose={() => setPaystubFor(undefined)}
          householdId={householdId}
          incomeSources={incomeSources}
          sourceId={paystubFor}
          people={memberNames}
          onSaved={() => { void fetchIncomeSources(); dialogs.notify('Paystub saved'); }}
        />
      )}
    </>
  );
}


/** This month's take-home (the column says monthly): worked out from the pay history, or the typed-in amount */
function IncomeAmount({ inc }: { inc: IncomeSource }) {
  const month = thisMonth();
  const start = historyStartMonth(inc);
  const [shown, setShown] = useState(false);
  if (start && month < start) return <span className="income-total-month">Starts {monthName(start)}</span>;
  // Pay is blurred until hovered, or tapped on a touch screen (a tap shows it, another hides it)
  const toggle = (e: React.SyntheticEvent) => { e.stopPropagation(); setShown((v) => !v); };
  return (
    <span className="income-total">
      <span
        className={shown ? 'money is-shown' : 'money'}
        role="button"
        tabIndex={0}
        aria-pressed={shown}
        aria-label={shown ? 'Hide amount' : 'Show amount'}
        onClick={toggle}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(e); } }}
      >
        {payMoney(start ? incomeInMonth(inc, month) : typedAmountInMonth(inc, month))}
      </span>
    </span>
  );
}

/** Where they work today (with a badge when they're on leave or not working), or their role: one table cell each. The rest is in the panel. */
function IncomeJob({ inc, part }: { inc: IncomeSource; part: 'employer' | 'role' }) {
  const today = todayIso();
  const seg = hasHistory(inc) ? segmentOn(inc, today) : null;
  const ended = seg?.kind === 'ended';
  if (part === 'role') {
    const role = ended ? undefined : seg ? seg.roleName : inc.job?.role;
    return role ? <span className="income-role" title={role}>{role}</span> : <span className="income-job-none">—</span>;
  }
  const employer = ended ? undefined : seg ? seg.employerName : inc.job?.employer;
  const status = ended ? { label: 'Not working', cls: 'partial-badge' }
    : seg?.kind === 'leave' ? { label: seg.change?.returnDate ? `On leave until ${payDay(seg.change.returnDate)}` : 'On leave', cls: 'unconfirmed-badge' }
    : null;
  if (!employer && !status) return <span className="income-job-none">—</span>;
  return (
    <span className="income-job">
      {employer && <span className="category-badge" title={employer}>{employer}</span>}
      {status && <span className={`status-badge ${status.cls}`}>{status.label}</span>}
    </span>
  );
}
