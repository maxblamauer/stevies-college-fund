import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDialogs } from '../ui/dialogContext';
import { allCategories, categoriesVersion } from '../../lib/categoryGroups';
import { collection, getDocs, deleteDoc, doc, orderBy, query, addDoc, updateDoc, deleteField } from 'firebase/firestore';
import { db } from '../../firebase';
import { buildExpenseHistory, expenseAmounts, expenseStatus, thisMonth } from '../../lib/fixedExpenses';
import { MonthInput } from '../ui/MonthInput';
import { FilterSelect } from '../ui/FilterSelect';
import { Modal, ModalBodyPanel } from '../ui/Modal';
import type { BudgetGoal, FixedExpense, IncomeSource } from '../../types';

import { type SettingsProps } from './shared';
import { RowActions } from '../ui/RowActions';
import { PaystubUpload } from './PaystubUpload';
import {
  FREQUENCY_LABELS, historyStartMonth, sortChanges, typedAmountInMonth, sortStubs, type IncomeChange, type PayFrequency, type Paystub, type TypedJob,
} from '../../../functions/src/payroll';
import { PayPanel } from './PayPanel';
import { ExpensePanel } from './ExpensePanel';
import { payDay, payMoney } from '../../lib/paystub';
import { hasHistory, segmentOn, typedRows } from '../../lib/payHistory';
import { IncomeChangeModal } from './IncomeChangeModal';
import { incomeInMonth } from '../views/data';
import { todayIso } from '../../lib/cycle';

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

/**
 * Settings › Income (each person's income and pay history) or Settings › Bills & budget (fixed expenses
 * and monthly limits). One component for both, so they share their data and dialogs.
 */
export function PlanSettings({ householdId, part }: SettingsProps & { part: 'income' | 'bills' }) {
  const dialogs = useDialogs();
  const [fixedExpenses, setFixedExpenses] = useState<(FixedExpense & { id: string })[]>([]);
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);
  const [expenseLabel, setExpenseLabel] = useState('');
  const [expenseCategory, setExpenseCategory] = useState('Utilities');
  // Each amount and the month it started, oldest first: the first payment, then each price change
  const [expenseRows, setExpenseRows] = useState<{ key: string; from: string; amount: string }[]>([]);
  const [expensePaidOff, setExpensePaidOff] = useState(false);
  const [expenseLastMonth, setExpenseLastMonth] = useState('');
  const [expenseError, setExpenseError] = useState('');
  const [addingExpense, setAddingExpense] = useState(false);
  const [expensePanelFor, setExpensePanelFor] = useState<string | null>(null);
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
  // The amount as saved. Typing a different one asks whether it changed from a month on, or was wrong all along.

  const [budgetGoals, setBudgetGoals] = useState<(BudgetGoal & { id: string })[]>([]);
  const [addingBudget, setAddingBudget] = useState(false);
  const [editingBudgetId, setEditingBudgetId] = useState<string | null>(null);
  const [budgetCategory, setBudgetCategory] = useState('');
  const [budgetAmount, setBudgetAmount] = useState('');
  const [budgetError, setBudgetError] = useState('');
  const catVersion = categoriesVersion();
  const categorySelectOptions = useMemo(
    () => allCategories().map((c) => ({ value: c, label: c })).sort((a, b) => a.label.localeCompare(b.label)),
    // catVersion: recompute when the household adds a category
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [catVersion],
  );
  const fetchFixedExpenses = useCallback(async () => {
    try {
      const snap = await getDocs(
        query(collection(db, 'households', householdId, 'fixedExpenses'), orderBy('label'))
      );
      setFixedExpenses(snap.docs.map((d) => ({ id: d.id, ...d.data() } as FixedExpense & { id: string })));
    } catch {
      setFixedExpenses([]);
    }
  }, [householdId]);

  const fetchIncomeSources = useCallback(async () => {
    try {
      const snap = await getDocs(
        query(collection(db, 'households', householdId, 'incomeSources'), orderBy('person'))
      );
      setIncomeSources(snap.docs.map((d) => ({ id: d.id, ...d.data() } as IncomeSource & { id: string })));
    } catch {
      setIncomeSources([]);
    }
  }, [householdId]);

  const fetchBudgetGoals = useCallback(async () => {
    try {
      const snap = await getDocs(collection(db, 'households', householdId, 'budgetGoals'));
      setBudgetGoals(
        snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as BudgetGoal & { id: string }))
          .sort((a, b) => a.category.localeCompare(b.category))
      );
    } catch {
      setBudgetGoals([]);
    }
  }, [householdId]);
  useEffect(() => {
    fetchFixedExpenses();
    fetchIncomeSources();
    getDocs(collection(db, 'households', householdId, 'members'))
      .then((snap) => setMemberNames(snap.docs.map((d) => d.get('name')).filter((n): n is string => typeof n === 'string' && n.trim() !== '')))
      .catch(() => setMemberNames([]));
    fetchBudgetGoals();
  }, [householdId, fetchFixedExpenses, fetchIncomeSources, fetchBudgetGoals]);

  const removeExpense = async (id: string) => {
    const e = fixedExpenses.find((x) => x.id === id);
    const body = e ? <>“{e.label}” (<span className="money">${e.amount}</span>/mo) will be removed.</> : 'This fixed expense will be removed.';
    if (!await dialogs.confirm({ title: 'Remove fixed expense?', body, confirmLabel: 'Remove', destructive: true })) return;
    try {
      await deleteDoc(doc(db, 'households', householdId, 'fixedExpenses', id));
      fetchFixedExpenses();
      dialogs.notify(`${e?.label ?? 'Expense'} removed`);
    } catch (err) {
      console.error('Remove error:', err);
      dialogs.notify('Couldn’t remove that. Try again.');
    }
  };

  /** Undo a raise, job, leave or job ending recorded by mistake */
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

  const removeBudget = async (id: string) => {
    const bg = budgetGoals.find((x) => x.id === id);
    const body = bg ? <>The {bg.category} budget (<span className="money">${bg.monthlyAmount}</span>/mo) will be removed.</> : 'This budget will be removed.';
    if (!await dialogs.confirm({ title: 'Remove budget?', body, confirmLabel: 'Remove', destructive: true })) return;
    try {
      await deleteDoc(doc(db, 'households', householdId, 'budgetGoals', id));
      fetchBudgetGoals();
      dialogs.notify(`${bg?.category ?? 'That'} budget removed`);
    } catch (err) {
      console.error('Remove error:', err);
      dialogs.notify('Couldn’t remove that. Try again.');
    }
  };
  const openAddExpense = () => {
    setAddingExpense(true);
    setEditingExpenseId(null);
    setExpenseLabel('');
    setExpenseCategory('Utilities');
    setExpenseRows([{ key: crypto.randomUUID(), from: thisMonth(), amount: '' }]);
    setExpensePaidOff(false);
    setExpenseLastMonth(thisMonth());
    setExpenseError('');
  };

  const openEditExpense = (e: FixedExpense & { id: string }) => {
    setAddingExpense(false);
    setEditingExpenseId(e.id);
    setExpenseLabel(e.label);
    setExpenseCategory(e.category);
    setExpensePaidOff(!!e.endDate);
    setExpenseLastMonth(e.endDate ? e.endDate.slice(0, 7) : thisMonth());
    setExpenseRows(expenseAmounts(e).map((a) => ({ key: crypto.randomUUID(), from: a.from, amount: String(a.amount) })));
    setExpenseError('');
  };

  const closeExpenseModal = () => {
    setAddingExpense(false);
    setEditingExpenseId(null);
    setExpenseError('');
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

  const saveExpense = async () => {
    const label = expenseLabel.trim();
    if (!label) { setExpenseError('Name is required.'); return; }
    if (expenseRows.some((r) => !r.amount.trim() || !(Number(r.amount) >= 0))) { setExpenseError('Enter each monthly amount. 0 is fine.'); return; }
    if (expenseRows.some((r) => !/^\d{4}-\d{2}$/.test(r.from))) { setExpenseError('Pick the month each amount started.'); return; }
    if (expenseRows.some((r, i) => i > 0 && r.from <= expenseRows[i - 1].from)) { setExpenseError('Each price change has to start after the one above it.'); return; }
    const built = buildExpenseHistory(expenseRows.map((r) => ({ amount: parseFloat(r.amount), from: r.from })), expensePaidOff ? expenseLastMonth : null);
    if ('error' in built) { setExpenseError(built.error); return; }
    setExpenseError('');

    const { endDate, ...history } = built;
    const data: Omit<FixedExpense, 'id'> = { label, category: expenseCategory, frequency: 'monthly', ...history };

    try {
      if (editingExpenseId) {
        await updateDoc(doc(db, 'households', householdId, 'fixedExpenses', editingExpenseId), { ...data, endDate: endDate ?? deleteField() });
      } else {
        await addDoc(collection(db, 'households', householdId, 'fixedExpenses'), endDate ? { ...data, endDate } : data);
      }
      closeExpenseModal();
      fetchFixedExpenses();
      dialogs.notify(editingExpenseId ? `${label} saved` : `${label} added`);
    } catch (err) {
      console.error('Save expense error:', err);
      setExpenseError(err instanceof Error ? err.message : 'Could not save.');
    }
  };

  const saveBudget = async () => {
    if (!editingBudgetId && !budgetCategory) { setBudgetError('Select a category.'); return; }
    const amount = parseFloat(budgetAmount);
    if (!amount || amount <= 0) { setBudgetError('Enter a valid amount.'); return; }
    setBudgetError('');
    try {
      if (editingBudgetId) {
        await updateDoc(doc(db, 'households', householdId, 'budgetGoals', editingBudgetId), { monthlyAmount: amount });
      } else {
        await addDoc(collection(db, 'households', householdId, 'budgetGoals'), { category: budgetCategory, monthlyAmount: amount });
      }
      dialogs.notify(editingBudgetId ? 'Budget saved' : `${budgetCategory} budget added`);
      setAddingBudget(false);
      setEditingBudgetId(null);
      fetchBudgetGoals();
    } catch (err) {
      console.error('Save budget error:', err);
      setBudgetError(err instanceof Error ? err.message : 'Could not save.');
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
          {part === 'income' && (<>
          {/* Income Section */}
          <div className="section-head">
            <div className="section-head-text">
              <h2 className="mappings-page-section-title">Income</h2>
              <p className="hint">
                Take-home income per person, for the surplus on the dashboard. Upload a paystub to work it out
                cheque by cheque, with CPP and EI stopping once they're maxed out.
              </p>
            </div>
            <div className="section-head-action income-head-actions">
              <button type="button" className="btn btn-sm" onClick={() => setPaystubFor(null)}>
                Upload paystub
              </button>
              <button type="button" className="btn btn-sm" onClick={openAddIncome}>
                Add income
              </button>
            </div>
          </div>

          <div className="table-wrapper">
            <table className="transactions-table mappings-income-table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Monthly income</th>
                  <th>Employer</th>
                  <th>Role</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {incomeSources.map((inc) => (
                  <tr key={inc.id} className="income-row" onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) setPanelFor(inc.id); }}>
                    <td className="mapping-cell-primary">
                      <button type="button" className="income-person" onClick={() => setPanelFor(inc.id)}>{inc.person}</button>
                    </td>
                    <td className="mapping-cell-meta income-cell"><IncomeAmount inc={inc} /></td>
                    <td className="mapping-cell-meta2 income-job-cell"><IncomeJob inc={inc} part="employer" /></td>
                    <td className="mapping-cell-meta3 income-role-cell"><IncomeJob inc={inc} part="role" /></td>
                    <td className="mapping-cell-actions">
                      <RowActions title={inc.person} actions={[{ label: 'Open pay history', onSelect: () => setPanelFor(inc.id) }]}>
                        <button type="button" className="btn btn-xs" onClick={() => setPanelFor(inc.id)}>Open</button>
                      </RowActions>
                    </td>
                  </tr>
                ))}
                {incomeSources.length === 0 && (
                  <tr>
                    <td colSpan={5} className="empty-state" style={{ padding: '20px 14px', borderBottom: 'none' }}>
                      No income sources yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </>)}

          {part === 'bills' && (<>
          {/* Fixed Expenses Section */}
          <div className="section-head">
            <div className="section-head-text">
              <h2 className="mappings-page-section-title">Fixed expenses</h2>
              <p className="hint">
                Bills paid outside your cards, like rent and utilities. Counted in your spending.
              </p>
            </div>
            <button type="button" className="btn btn-sm section-head-action" onClick={openAddExpense}>
              Add expense
            </button>
          </div>

          <div className="table-wrapper">
            <table className="transactions-table fixed-expenses-table bills-table">
              <thead>
                <tr>
                  <th>Expense</th>
                  <th>Monthly amount</th>
                  <th>Category</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {/* Bills still being paid first, then those that ended */}
                {[...fixedExpenses].sort((a, b) => Number(expenseStatus(a) === 'ended') - Number(expenseStatus(b) === 'ended')).map((e) => (
                  <tr key={e.id} className={`income-row${expenseStatus(e) === 'ended' ? ' is-ended' : ''}`} onClick={(ev) => { if (!(ev.target as HTMLElement).closest('button')) setExpensePanelFor(e.id); }}>
                    <td className="mapping-cell-primary">
                      <button type="button" className="income-person" onClick={() => setExpensePanelFor(e.id)}>{e.label}</button>
                    </td>
                    <td className="mapping-cell-meta fixed-expense-amount">
                      {/* A paid-off bill keeps its last amount, struck through, with when it ended */}
                      <span className="income-total expense-amount">
                        <span className={`money${expenseStatus(e) === 'ended' ? ' expense-struck' : ''}`}>{payMoney(e.amount)}</span>
                        {expenseStatus(e) === 'ended' && <span className="status-badge category-badge">Ended {monthName(e.endDate!.slice(0, 7))}</span>}
                        {expenseStatus(e) === 'ending' && <span className="status-badge unconfirmed-badge">Ends {monthName(e.endDate!.slice(0, 7))}</span>}
                        {expenseStatus(e) === 'planned' && <span className="status-badge reimbursed-badge">Starts {monthName(e.startDate.slice(0, 7))}</span>}
                      </span>
                    </td>
                    <td className="mapping-cell-meta2">
                      <span className={`category-badge cat-${e.category.toLowerCase().replace(/[^a-z]/g, '-')}`}>{e.category}</span>
                    </td>
                    <td className="mapping-cell-actions">
                      <RowActions title={e.label} actions={[{ label: 'Open', onSelect: () => setExpensePanelFor(e.id) }]}>
                        <button type="button" className="btn btn-xs" onClick={() => setExpensePanelFor(e.id)}>Open</button>
                      </RowActions>
                    </td>
                  </tr>
                ))}
                {fixedExpenses.length === 0 && (
                  <tr>
                    <td colSpan={4} className="empty-state" style={{ padding: '20px 14px', borderBottom: 'none' }}>
                      No fixed expenses yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Budget Section */}
          <div className="section-head">
            <div className="section-head-text">
              <h2 className="mappings-page-section-title">Budget</h2>
              <p className="hint">
                Monthly limits per category, marked on the dashboard.
              </p>
            </div>
            <button type="button" className="btn btn-sm section-head-action" onClick={() => {
              setAddingBudget(true);
              setBudgetCategory('');
              setBudgetAmount('');
              setBudgetError('');
            }}>
              Add budget
            </button>
          </div>

          <div className="table-wrapper">
            <table className="transactions-table fixed-expenses-table budget-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Monthly limit</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {budgetGoals.map((bg) => {
                  const edit = () => { setEditingBudgetId(bg.id); setBudgetCategory(bg.category); setBudgetAmount(String(bg.monthlyAmount)); setBudgetError(''); };
                  return (
                    <tr key={bg.id} className="income-row" onClick={(ev) => { if (!(ev.target as HTMLElement).closest('button')) edit(); }}>
                      <td className="mapping-cell-primary">
                        <button type="button" className="income-person" onClick={edit}>{bg.category}</button>
                      </td>
                      <td className="mapping-cell-meta fixed-expense-amount">
                        <span className="income-total"><span className="money">{payMoney(bg.monthlyAmount)}</span></span>
                      </td>
                      <td className="mapping-cell-actions">
                        <RowActions title={bg.category} actions={[{ label: 'Edit', onSelect: edit }]}>
                          <button type="button" className="btn btn-xs" onClick={edit}>Edit</button>
                        </RowActions>
                      </td>
                    </tr>
                  );
                })}
                {budgetGoals.length === 0 && (
                  <tr>
                    <td colSpan={3} className="empty-state" style={{ padding: '20px 14px', borderBottom: 'none' }}>
                      No budget limits set.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </>)}
      <Modal
        open={addingExpense || editingExpenseId !== null}
        onClose={closeExpenseModal}
        title={editingExpenseId ? 'Edit expense' : 'Add fixed expense'}
        description="The monthly amount, and when it went up or down. Earlier months keep what was paid then."
      >
        <ModalBodyPanel>
          <div className="edit-card-panel-fields">
            <label className="edit-card-field">
              <span className="edit-card-field-label">Name</span>
              <input
                type="text"
                className="household-input"
                placeholder="e.g. Rent, Hydro, Insurance"
                value={expenseLabel}
                onChange={(e) => setExpenseLabel(e.target.value)}
              />
            </label>
            <label className="edit-card-field">
              <span className="edit-card-field-label">Category</span>
              <FilterSelect
                className="filter-pill mapping-category-select"
                value={expenseCategory}
                onChange={setExpenseCategory}
                options={categorySelectOptions}
              />
            </label>
            <div className="income-timeline" role="group" aria-label="Monthly amounts">
              {expenseRows.map((r, i) => {
                const set = (patch: Partial<typeof r>) => setExpenseRows((xs) => xs.map((x) => (x.key === r.key ? { ...x, ...patch } : x)));
                return (
                  <div key={r.key} className="income-amount-card">
                    {expenseRows.length > 1 && (
                      <div className="income-amount-card-head">
                        <span>{i === 0 ? 'First' : `Price change ${i}`}</span>
                        <button type="button" className="pay-link income-amount-remove" onClick={() => setExpenseRows((xs) => xs.filter((x) => x.key !== r.key))}>
                          Remove
                        </button>
                      </div>
                    )}
                    <div className="income-amount-grid">
                      <div className="edit-card-field">
                        <span className="edit-card-field-label">{i === 0 ? 'First payment' : 'Starting'}</span>
                        <MonthInput label={i === 0 ? 'First payment' : 'Starting'} value={r.from} onChange={(v) => set({ from: v })} />
                      </div>
                      <label className="edit-card-field">
                        <span className="edit-card-field-label">Monthly amount</span>
                        <input
                          type="number"
                          className="household-input money"
                          placeholder="0.00"
                          min="0"
                          step="0.01"
                          value={r.amount}
                          onChange={(ev) => set({ amount: ev.target.value })}
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
              <button
                type="button"
                className="btn btn-xs income-earlier-add"
                title="When the price went up or down, and the new amount. Months before keep the old amount."
                onClick={() => setExpenseRows((xs) => [...xs, { key: crypto.randomUUID(), from: '', amount: '' }])}
              >
                Add a price change
              </button>
            </div>
            <div className="expense-paid-off">
              <label className="expense-choice">
                <input type="checkbox" checked={expensePaidOff} onChange={(e) => setExpensePaidOff(e.target.checked)} />
                <span>Paid off or cancelled</span>
              </label>
              {expensePaidOff && (
                <div className="expense-choice-detail">
                  <span className="edit-card-field-label">Last payment</span>
                  <MonthInput label="Last payment" value={expenseLastMonth} onChange={setExpenseLastMonth} />
                  <span className="edit-card-field-hint">Earlier months keep what you paid. Nothing is counted after this.</span>
                </div>
              )}
            </div>
          </div>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          <button type="button" className="btn" onClick={closeExpenseModal}>Cancel</button>
          <button type="button" className="btn btn-save" onClick={() => void saveExpense()}>
            {editingExpenseId ? 'Save changes' : 'Add expense'}
          </button>
        </div>
        {expenseError && (
          <p className="login-error household-inline-error edit-card-panel-error">{expenseError}</p>
        )}
      </Modal>

      <Modal
        open={addingBudget || editingBudgetId !== null}
        onClose={() => { setAddingBudget(false); setEditingBudgetId(null); }}
        title={editingBudgetId ? `${budgetCategory} budget` : 'Add budget'}
        description="Set a monthly spending limit for a category."
      >
        <ModalBodyPanel>
          <div className="edit-card-panel-fields">
            {!editingBudgetId && (
              <label className="edit-card-field">
                <span className="edit-card-field-label">Category</span>
                <select
                  className="household-input"
                  value={budgetCategory}
                  onChange={(e) => setBudgetCategory(e.target.value)}
                  style={{ marginBottom: 0 }}
                >
                  <option value="">Select category...</option>
                  {allCategories()
                    .filter((c) => c !== 'Payment' && !budgetGoals.some((bg) => bg.category === c))
                    .map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                </select>
              </label>
            )}
            <label className="edit-card-field">
              <span className="edit-card-field-label">Monthly limit</span>
              <input
                type="number"
                className="household-input money"
                placeholder="0.00"
                value={budgetAmount}
                onChange={(e) => setBudgetAmount(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void saveBudget();
                  }
                }}
                min="0"
                step="0.01"
                style={{ marginBottom: 0 }}
                autoFocus={!!editingBudgetId}
              />
            </label>
          </div>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          {editingBudgetId && (
            <button type="button" className="btn pay-remove edit-card-panel-remove" onClick={() => { const id = editingBudgetId; setEditingBudgetId(null); void removeBudget(id); }}>
              Remove
            </button>
          )}
          <button type="button" className="btn" onClick={() => { setAddingBudget(false); setEditingBudgetId(null); }}>
            Cancel
          </button>
          <button type="button" className="btn btn-save" onClick={() => void saveBudget()}>
            {editingBudgetId ? 'Save changes' : 'Add budget'}
          </button>
        </div>
        {budgetError && (
          <p className="login-error household-inline-error edit-card-panel-error">{budgetError}</p>
        )}
      </Modal>

      <Modal
        open={addingIncome || editingIncomeId !== null}
        onClose={closeIncomeModal}
        title={editingIncomeId ? `${incomePerson}’s income` : 'Add income'}
        description={incomeStart
          ? `Pay before ${monthName(incomeStart)}, when the paystubs start. Have a paystub from that time? Upload it instead from Add.`
          : 'Monthly take-home pay. If it changed, add when the new amount started.'}
      >
        <ModalBodyPanel>
          <div className="edit-card-panel-fields">
            {!editingIncomeId && (
              <label className="edit-card-field">
                <span className="edit-card-field-label">Person</span>
                <input
                  type="text"
                  className="household-input"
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
                            className="household-input"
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
                          className="household-input money"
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
                          className="household-input"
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
                          className="household-input"
                          placeholder="e.g. Analyst"
                          maxLength={80}
                          value={r.role}
                          onChange={(ev) => set({ role: ev.target.value })}
                        />
                      </label>
                      <label className="edit-card-field">
                        <span className="edit-card-field-label">How often paid (optional)</span>
                        <select
                          className={`household-input${r.frequency ? '' : ' is-placeholder'}`}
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
                          className="household-input money"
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
          <button type="button" className="btn btn-save" onClick={() => void saveIncome()}>
            {editingIncomeId ? 'Save changes' : 'Add income'}
          </button>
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
                  className="household-input"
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
                  className="household-input"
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
            <button type="button" className="btn btn-save" onClick={() => void saveStubEdit()}>Save changes</button>
          </div>
          {stubEdit.error && <p className="login-error household-inline-error edit-card-panel-error">{stubEdit.error}</p>}
        </Modal>
      )}
      {expensePanelFor && editingExpenseId === null && fixedExpenses.find((x) => x.id === expensePanelFor) && (
        <ExpensePanel
          e={fixedExpenses.find((x) => x.id === expensePanelFor)!}
          onClose={() => setExpensePanelFor(null)}
          onEdit={() => openEditExpense(fixedExpenses.find((x) => x.id === expensePanelFor)!)}
          onRemove={() => { const id = expensePanelFor; setExpensePanelFor(null); void removeExpense(id); }}
        />
      )}
      {panelFor && !changeFor && paystubFor === undefined && editingIncomeId === null && !stubEdit && incomeSources.find((s) => s.id === panelFor) && (
        <PayPanel
          inc={incomeSources.find((s) => s.id === panelFor)!}
          onClose={() => setPanelFor(null)}
          onUploadPaystub={() => setPaystubFor(panelFor)}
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
  if (start && month < start) return <span className="income-total-month">Starts {monthName(start)}</span>;
  return (
    <span className="income-total">
      <span className="money">{payMoney(start ? incomeInMonth(inc, month) : typedAmountInMonth(inc, month))}</span>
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
