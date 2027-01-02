import { DemoLock } from '../../components/ui/Locked';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs, deleteDoc, doc, orderBy, query, addDoc, updateDoc, deleteField } from 'firebase/firestore';
import { db } from '../../firebase';
import type { BudgetGoal, FixedExpense } from '../../types';
import { allCategories, categoriesVersion } from '../../lib/categoryGroups';
import { buildExpenseHistory, expenseAmounts, expenseStatus, thisMonth } from '../../lib/fixedExpenses';
import { payMoney } from '../../lib/paystub';
import { useDialogs } from '../../components/ui/dialogContext';
import { FilterSelect } from '../../components/ui/FilterSelect';
import { Modal, ModalBodyPanel } from '../../components/ui/Modal';
import { MonthInput } from '../../components/ui/MonthInput';
import { RowActions } from '../../components/ui/RowActions';
import { SectionHead } from '../../components/ui/SectionHead';
import { ExpensePanel } from './ExpensePanel';
import { type SettingsProps } from './shared';

function monthName(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-CA', { month: 'short', year: 'numeric' });
}

/** When a bill that isn't simply current starts or stops: "Ends Dec 2026" */
function expenseStatusText(e: FixedExpense): string {
  const status = expenseStatus(e);
  if (status === 'planned') return `Starts ${monthName(e.startDate.slice(0, 7))}`;
  return `${status === 'ended' ? 'Ended' : 'Ends'} ${monthName(e.endDate!.slice(0, 7))}`;
}

/** Settings › Bills & budget: fixed expenses paid outside the cards, and monthly limits per category. */
export function BillsSettings({ householdId }: SettingsProps) {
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
  // Empty rows wait for the first reads, so they don't flash before the rows arrive
  const [expensesLoaded, setExpensesLoaded] = useState(false);
  const [goalsLoaded, setGoalsLoaded] = useState(false);
  const fetchFixedExpenses = useCallback(async () => {
    try {
      const snap = await getDocs(
        query(collection(db, 'households', householdId, 'fixedExpenses'), orderBy('label'))
      );
      setFixedExpenses(snap.docs.map((d) => ({ id: d.id, ...d.data() } as FixedExpense & { id: string })));
    } catch {
      setFixedExpenses([]);
    } finally {
      setExpensesLoaded(true);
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
    } finally {
      setGoalsLoaded(true);
    }
  }, [householdId]);
  useEffect(() => {
    fetchFixedExpenses();
    fetchBudgetGoals();
  }, [fetchFixedExpenses, fetchBudgetGoals]);

  const removeExpense = async (id: string) => {
    const e = fixedExpenses.find((x) => x.id === id);
    const body = e ? <>“{e.label}” (<span className="money">{payMoney(e.amount)}</span>/mo) will be removed.</> : 'This fixed expense will be removed.';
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
  const removeBudget = async (id: string) => {
    const bg = budgetGoals.find((x) => x.id === id);
    const body = bg ? <>The {bg.category} budget (<span className="money">{payMoney(bg.monthlyAmount)}</span>/mo) will be removed.</> : 'This budget will be removed.';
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

  return (
    <>
          {/* Fixed Expenses Section */}
          <SectionHead
            title="Fixed expenses"
            hint="Bills paid outside your cards, like rent and utilities. Counted in your spending."
            action={
              <button type="button" className="btn btn-sm section-head-action" onClick={openAddExpense}>
                Add expense
              </button>
            }
          />

          <div className="table-wrapper">
            <table className="data-table fixed-expenses-table bills-table">
              <thead>
                <tr>
                  <th>Expense</th>
                  <th className="amount-col">Monthly amount</th>
                  <th>Category</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {/* Bills still being paid first, then those that ended */}
                {[...fixedExpenses].sort((a, b) => Number(expenseStatus(a) === 'ended') - Number(expenseStatus(b) === 'ended')).map((e) => (
                  <tr key={e.id} className={`income-row${expenseStatus(e) === 'ended' ? ' is-ended' : ''}`}>
                    <td className="primary-cell">
                      <strong className="income-person">{e.label}</strong>
                    </td>
                    <td className="meta-cell fixed-expense-amount amount-cell">
                      {/* $amount, then when the bill starts or ends. A paid-off bill keeps its last amount, struck through */}
                      <span className="income-total expense-amount">
                        {/* The strike goes on the number itself, not the wider box that lines the amounts up */}
                        <span className="money">{expenseStatus(e) === 'ended' ? <span className="expense-struck">{payMoney(e.amount)}</span> : payMoney(e.amount)}</span>
                        {expenseStatus(e) === 'ended' && <span className="status-badge category-badge">{expenseStatusText(e)}</span>}
                        {expenseStatus(e) === 'ending' && <span className="status-badge unconfirmed-badge">{expenseStatusText(e)}</span>}
                        {expenseStatus(e) === 'planned' && <span className="status-badge reimbursed-badge">{expenseStatusText(e)}</span>}
                      </span>
                    </td>
                    <td className="meta2-cell">
                      <span className={`category-badge cat-${e.category.toLowerCase().replace(/[^a-z]/g, '-')}`}>{e.category}</span>
                      {/* Phones: the start or end reads after the category instead of as a badge by the amount */}
                      {expenseStatus(e) !== 'current' && <span className="expense-status-note">{expenseStatusText(e)}</span>}
                    </td>
                    <td className="actions-cell">
                      <RowActions title={e.label} actions={[{ label: 'Open', onSelect: () => setExpensePanelFor(e.id) }]}>
                        <button type="button" className="btn btn-xs" onClick={() => setExpensePanelFor(e.id)}>Open</button>
                      </RowActions>
                    </td>
                  </tr>
                ))}
                {expensesLoaded && fixedExpenses.length === 0 && (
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
          <SectionHead
            title="Budget"
            hint="Monthly limits per category, marked on the dashboard."
            action={
              <button type="button" className="btn btn-sm section-head-action" onClick={() => {
                setAddingBudget(true);
                setBudgetCategory('');
                setBudgetAmount('');
                setBudgetError('');
              }}>
                Add budget
              </button>
            }
          />

          <div className="table-wrapper">
            <table className="data-table fixed-expenses-table budget-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="amount-col">Monthly limit</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {budgetGoals.map((bg) => {
                  const edit = () => { setEditingBudgetId(bg.id); setBudgetCategory(bg.category); setBudgetAmount(String(bg.monthlyAmount)); setBudgetError(''); };
                  return (
                    <tr key={bg.id} className="income-row">
                      <td className="primary-cell">
                        <strong className="income-person">{bg.category}</strong>
                      </td>
                      <td className="meta-cell fixed-expense-amount amount-cell">
                        <span className="income-total"><span className="money">{payMoney(bg.monthlyAmount)}</span></span>
                      </td>
                      <td className="actions-cell">
                        <RowActions title={bg.category} actions={[{ label: 'Edit', onSelect: edit }]}>
                          <button type="button" className="btn btn-xs" onClick={edit}>Edit</button>
                        </RowActions>
                      </td>
                    </tr>
                  );
                })}
                {goalsLoaded && budgetGoals.length === 0 && (
                  <tr>
                    <td colSpan={3} className="empty-state" style={{ padding: '20px 14px', borderBottom: 'none' }}>
                      No budget limits set.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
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
                className="text-input"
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
                          className="text-input money"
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
          <DemoLock><button type="button" className="btn btn-save" onClick={() => void saveExpense()}>
            {editingExpenseId ? 'Save' : 'Add expense'}
          </button></DemoLock>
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
                  className="text-input"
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
                className="text-input money"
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
            <DemoLock><button type="button" className="btn btn-remove" onClick={() => { const id = editingBudgetId; setEditingBudgetId(null); void removeBudget(id); }}>
              Remove
            </button></DemoLock>
          )}
          <button type="button" className="btn" onClick={() => { setAddingBudget(false); setEditingBudgetId(null); }}>
            Cancel
          </button>
          <DemoLock><button type="button" className="btn btn-save" onClick={() => void saveBudget()}>
            {editingBudgetId ? 'Save' : 'Add budget'}
          </button></DemoLock>
        </div>
        {budgetError && (
          <p className="login-error household-inline-error edit-card-panel-error">{budgetError}</p>
        )}
      </Modal>
      {expensePanelFor && editingExpenseId === null && fixedExpenses.find((x) => x.id === expensePanelFor) && (
        <ExpensePanel
          e={fixedExpenses.find((x) => x.id === expensePanelFor)!}
          onClose={() => setExpensePanelFor(null)}
          onEdit={() => openEditExpense(fixedExpenses.find((x) => x.id === expensePanelFor)!)}
          onRemove={() => { const id = expensePanelFor; setExpensePanelFor(null); void removeExpense(id); }}
        />
      )}
    </>
  );
}
