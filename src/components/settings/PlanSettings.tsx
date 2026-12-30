import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDialogs } from '../ui/dialogContext';
import { allCategories, categoriesVersion } from '../../lib/categoryGroups';
import { collection, getDocs, deleteDoc, doc, orderBy, query, addDoc, updateDoc, deleteField } from 'firebase/firestore';
import { db } from '../../firebase';
import { buildExpenseHistory, expenseAmounts, nextMonth, thisMonth } from '../../lib/fixedExpenses';
import { MonthInput } from '../ui/MonthInput';
import { FilterSelect } from '../ui/FilterSelect';
import { Modal, ModalBodyPanel } from '../ui/Modal';
import type { BudgetGoal, FixedExpense, IncomeSource } from '../../types';

import { type SettingsProps } from './shared';
import { RowActions } from '../ui/RowActions';

/** 'YYYY-MM' as 'Mar 2026' */
function monthName(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-CA', { month: 'short', year: 'numeric' });
}

/** 'Aug to Oct 2026', 'Dec 2025 to Mar 2026', or 'Aug 2026' for one month */
function monthRange(from: string, to: string): string {
  if (from === to) return monthName(to);
  const short = (k: string) => new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, 1).toLocaleDateString('en-CA', { month: 'short' });
  return from.slice(0, 4) === to.slice(0, 4) ? `${short(from)} to ${monthName(to)}` : `${monthName(from)} to ${monthName(to)}`;
}

export function PlanSettings({ householdId }: SettingsProps) {
  const dialogs = useDialogs();
  const [fixedExpenses, setFixedExpenses] = useState<(FixedExpense & { id: string })[]>([]);
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);
  const [expenseLabel, setExpenseLabel] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseCategory, setExpenseCategory] = useState('Utilities');
  // The month the current amount started ('YYYY-MM'). Earlier amounts each start at their own month.
  const [expenseStartDate, setExpenseStartDate] = useState('');
  const [expensePaidOff, setExpensePaidOff] = useState(false);
  const [expenseLastMonth, setExpenseLastMonth] = useState('');
  // The amount as saved. Typing a different one asks whether it changed from a month on, or was wrong all along.
  const [expenseSavedAmount, setExpenseSavedAmount] = useState<number | null>(null);
  const [expenseChangeKind, setExpenseChangeKind] = useState<'from' | 'fix'>('from');
  const [expenseChangeFrom, setExpenseChangeFrom] = useState('');
  const [expenseError, setExpenseError] = useState('');
  const [expenseEarlier, setExpenseEarlier] = useState<{ amount: string; from: string }[]>([]);
  const [addingExpense, setAddingExpense] = useState(false);

  const [incomeSources, setIncomeSources] = useState<(IncomeSource & { id: string })[]>([]);
  const [editingIncomeId, setEditingIncomeId] = useState<string | null>(null);
  const [incomePerson, setIncomePerson] = useState('');
  const [incomeAmount, setIncomeAmount] = useState('');
  const [incomeEarlier, setIncomeEarlier] = useState<{ amount: string; until: string }[]>([]);
  const [incomeError, setIncomeError] = useState('');
  const [addingIncome, setAddingIncome] = useState(false);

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
    fetchBudgetGoals();
  }, [fetchFixedExpenses, fetchIncomeSources, fetchBudgetGoals]);

  const removeExpense = async (id: string) => {
    const e = fixedExpenses.find((x) => x.id === id);
    const body = e ? <>“{e.label}” (<span className="money">${e.amount}</span>/mo) will be removed.</> : 'This fixed expense will be removed.';
    if (!await dialogs.confirm({ title: 'Remove fixed expense?', body, confirmLabel: 'Remove', destructive: true })) return;
    try {
      await deleteDoc(doc(db, 'households', householdId, 'fixedExpenses', id));
      fetchFixedExpenses();
    } catch (err) {
      console.error('Remove error:', err);
      dialogs.notify('Couldn’t remove that. Try again.');
    }
  };

  const removeIncome = async (id: string) => {
    const inc = incomeSources.find((x) => x.id === id);
    const body = inc ? `${inc.person}’s income will be removed.` : 'This income will be removed.';
    if (!await dialogs.confirm({ title: 'Remove income?', body, confirmLabel: 'Remove', destructive: true })) return;
    try {
      await deleteDoc(doc(db, 'households', householdId, 'incomeSources', id));
      fetchIncomeSources();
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
    } catch (err) {
      console.error('Remove error:', err);
      dialogs.notify('Couldn’t remove that. Try again.');
    }
  };
  const openAddExpense = () => {
    setAddingExpense(true);
    setEditingExpenseId(null);
    setExpenseLabel('');
    setExpenseAmount('');
    setExpenseCategory('Utilities');
    setExpenseStartDate(thisMonth());
    setExpensePaidOff(false);
    setExpenseLastMonth(thisMonth());
    setExpenseSavedAmount(null);
    setExpenseEarlier([]);
    setExpenseError('');
  };

  const openEditExpense = (e: FixedExpense & { id: string }) => {
    setAddingExpense(false);
    setEditingExpenseId(e.id);
    setExpenseLabel(e.label);
    setExpenseAmount(String(e.amount));
    setExpenseCategory(e.category);
    setExpensePaidOff(!!e.endDate);
    setExpenseLastMonth(e.endDate ? e.endDate.slice(0, 7) : thisMonth());
    setExpenseSavedAmount(e.amount);
    setExpenseChangeKind('from');
    setExpenseChangeFrom(thisMonth());
    const amounts = expenseAmounts(e);
    setExpenseEarlier(amounts.slice(0, -1).map((a) => ({ amount: String(a.amount), from: a.from })));
    setExpenseStartDate(amounts[amounts.length - 1].from);
    setExpenseError('');
  };

  const closeExpenseModal = () => {
    setAddingExpense(false);
    setEditingExpenseId(null);
    setExpenseError('');
  };

  const expenseAmountChanged = expenseSavedAmount !== null && expenseAmount.trim() !== '' && Number(expenseAmount) !== expenseSavedAmount;

  const saveExpense = async () => {
    const label = expenseLabel.trim();
    if (!label) { setExpenseError('Name is required.'); return; }
    const amount = parseFloat(expenseAmount);
    if (!Number.isFinite(amount) || amount < 0) { setExpenseError('Enter the monthly amount. 0 is fine.'); return; }
    const amounts = expenseEarlier
      .filter((e) => e.amount.trim() || e.from)
      .map((e) => ({ amount: parseFloat(e.amount), from: e.from }));
    if (expenseAmountChanged && expenseChangeKind === 'from') {
      if (expenseChangeFrom <= expenseStartDate) {
        setExpenseError(`The old amount started in ${monthName(expenseStartDate)}. Pick a later month, or choose “I entered it wrong”.`);
        return;
      }
      amounts.push({ amount: expenseSavedAmount!, from: expenseStartDate }, { amount, from: expenseChangeFrom });
    } else {
      amounts.push({ amount, from: expenseStartDate });
    }
    const built = buildExpenseHistory(amounts, expensePaidOff ? expenseLastMonth : null);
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
    setIncomeAmount('');
    setIncomeEarlier([]);
    setIncomeError('');
  };

  const openEditIncome = (inc: IncomeSource & { id: string }) => {
    setAddingIncome(false);
    setEditingIncomeId(inc.id);
    setIncomePerson(inc.person);
    setIncomeAmount(String(inc.amount));
    setIncomeEarlier((inc.earlier ?? []).map((e) => ({ amount: String(e.amount), until: e.until })));
    setIncomeError('');
  };

  const closeIncomeModal = () => {
    setAddingIncome(false);
    setEditingIncomeId(null);
    setIncomeError('');
  };

  const saveIncome = async () => {
    const person = incomePerson.trim();
    if (!person) { setIncomeError('Name is required.'); return; }
    const amount = parseFloat(incomeAmount);
    if (!amount || amount <= 0) { setIncomeError('Enter a valid amount.'); return; }
    const earlier = incomeEarlier
      .filter((e) => e.amount.trim() || e.until)
      .map((e) => ({ amount: parseFloat(e.amount), until: e.until }));
    if (earlier.some((e) => !e.amount || e.amount <= 0 || !/^\d{4}-\d{2}$/.test(e.until))) {
      setIncomeError('Each earlier amount needs an amount and the last month it was earned.');
      return;
    }
    earlier.sort((a, b) => a.until.localeCompare(b.until));
    setIncomeError('');

    const data: Omit<IncomeSource, 'id'> = { person, amount, earlier };

    try {
      if (editingIncomeId) {
        await updateDoc(doc(db, 'households', householdId, 'incomeSources', editingIncomeId), data);
      } else {
        await addDoc(collection(db, 'households', householdId, 'incomeSources'), data);
      }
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
          <div className="section-head">
            <div className="section-head-text">
              <h2 className="mappings-page-section-title">Income</h2>
              <p className="hint">
                Monthly income per person, for the surplus on the dashboard.
              </p>
            </div>
            <button type="button" className="btn btn-sm section-head-action" onClick={openAddIncome}>
              Add income
            </button>
          </div>

          <div className="table-wrapper">
            <table className="transactions-table mappings-income-table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Monthly income</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {incomeSources.map((inc) => (
                  <tr key={inc.id}>
                    <td className="mapping-cell-primary">
                      <strong>{inc.person}</strong>
                    </td>
                    <td className="mapping-cell-meta income-amount">
                      <span className="income-now">
                        ${inc.amount.toLocaleString('en-CA', { minimumFractionDigits: 2 })}/mo
                        {(inc.earlier ?? []).length > 0 && (
                          <span className="income-badge">Current, since {monthName(nextMonth(inc.earlier![inc.earlier!.length - 1].until))}</span>
                        )}
                      </span>
                      {/* Earlier amounts, newest first, each with the months it covered */}
                      {[...(inc.earlier ?? [])].map((e, i, all) => ({ e, from: i > 0 ? nextMonth(all[i - 1].until) : null })).reverse().map(({ e, from }) => (
                        <span key={e.until} className="income-earlier">
                          ${e.amount.toLocaleString('en-CA', { minimumFractionDigits: 2 })}/mo, {from ? monthRange(from, e.until) : `until ${monthName(e.until)}`}
                        </span>
                      ))}
                    </td>
                    <td className="mapping-cell-actions">
                      <RowActions title={inc.person} actions={[
                        { label: 'Edit', onSelect: () => openEditIncome(inc) },
                        { label: 'Remove', destructive: true, onSelect: () => void removeIncome(inc.id) },
                      ]}>
                        <button type="button" className="btn btn-xs" onClick={() => openEditIncome(inc)}>
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-xs btn-destructive"
                          onClick={() => void removeIncome(inc.id)}
                        >
                          Remove
                        </button>
                      </RowActions>
                    </td>
                  </tr>
                ))}
                {incomeSources.length === 0 && (
                  <tr>
                    <td colSpan={3} className="empty-state" style={{ padding: '20px 14px', borderBottom: 'none' }}>
                      No income sources yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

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
            <table className="transactions-table fixed-expenses-table">
              <thead>
                <tr>
                  <th>Expense</th>
                  <th>Amount</th>
                  <th>Category</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {fixedExpenses.map((e) => (
                  <tr key={e.id}>
                    <td className="mapping-cell-primary">
                      <strong>{e.label}</strong>
                      {e.endDate && e.endDate.slice(0, 7) <= thisMonth() && <span className="fixed-expense-ended"> (ended)</span>}
                      {/* Totals only count a bill from its start month, so show it */}
                      {e.startDate && (
                        <span className="income-earlier">
                          {e.endDate ? monthRange(e.startDate.slice(0, 7), e.endDate.slice(0, 7)) : `Since ${monthName(e.startDate.slice(0, 7))}`}
                        </span>
                      )}
                    </td>
                    <td className="mapping-cell-meta fixed-expense-amount">
                      <span className="income-now">
                        ${e.amount.toLocaleString('en-CA', { minimumFractionDigits: 2 })}/mo
                        {(e.earlier ?? []).length > 0 && (
                          <span className="income-badge">{e.endDate ? 'Last' : 'Current'}, since {monthName(nextMonth(e.earlier![e.earlier!.length - 1].until))}</span>
                        )}
                      </span>
                      {/* Earlier amounts, newest first, each with the months it covered */}
                      {[...(e.earlier ?? [])].map((x, i, all) => ({ x, from: i > 0 ? nextMonth(all[i - 1].until) : e.startDate.slice(0, 7) })).reverse().map(({ x, from }) => (
                        <span key={x.until} className="income-earlier">
                          ${x.amount.toLocaleString('en-CA', { minimumFractionDigits: 2 })}/mo, {monthRange(from, x.until)}
                        </span>
                      ))}
                    </td>
                    <td className="mapping-cell-meta2">
                      <span className={`category-badge cat-${e.category.toLowerCase().replace(/[^a-z]/g, '-')}`}>
                        {e.category}
                      </span>
                    </td>
                    <td className="mapping-cell-actions">
                      <RowActions title={e.label} actions={[
                        { label: 'Edit', onSelect: () => openEditExpense(e) },
                        { label: 'Remove', destructive: true, onSelect: () => void removeExpense(e.id) },
                      ]}>
                        <button type="button" className="btn btn-xs" onClick={() => openEditExpense(e)}>
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-xs btn-destructive"
                          onClick={() => void removeExpense(e.id)}
                        >
                          Remove
                        </button>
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
            <table className="transactions-table fixed-expenses-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Monthly limit</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {budgetGoals.map((bg) => (
                  <tr key={bg.id}>
                    <td className="mapping-cell-primary">
                      <strong>{bg.category}</strong>
                    </td>
                    <td className="mapping-cell-meta fixed-expense-amount">
                      ${bg.monthlyAmount.toLocaleString('en-CA', { minimumFractionDigits: 2 })}/mo
                    </td>
                    <td className="mapping-cell-actions">
                      <RowActions title={bg.category} actions={[
                        { label: 'Edit', onSelect: () => {
                        setEditingBudgetId(bg.id);
                        setBudgetCategory(bg.category);
                        setBudgetAmount(String(bg.monthlyAmount));
                        setBudgetError('');
                      } },
                        { label: 'Remove', destructive: true, onSelect: () => void removeBudget(bg.id) },
                      ]}>
                        <button type="button" className="btn btn-xs" onClick={() => {
                          setEditingBudgetId(bg.id);
                          setBudgetCategory(bg.category);
                          setBudgetAmount(String(bg.monthlyAmount));
                          setBudgetError('');
                        }}>
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-xs btn-destructive"
                          onClick={() => void removeBudget(bg.id)}
                        >
                          Remove
                        </button>
                      </RowActions>
                    </td>
                  </tr>
                ))}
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
      <Modal
        open={addingExpense || editingExpenseId !== null}
        onClose={closeExpenseModal}
        title={editingExpenseId ? 'Edit expense' : 'Add fixed expense'}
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
              <span className="edit-card-field-label">Monthly amount</span>
              <input
                type="number"
                className="household-input money"
                placeholder="0.00"
                min="0"
                step="0.01"
                value={expenseAmount}
                onChange={(e) => setExpenseAmount(e.target.value)}
              />
            </label>
            {expenseAmountChanged && (
              <fieldset className="expense-change">
                <legend className="edit-card-field-label">What happened?</legend>
                <label className="expense-choice">
                  <input type="radio" name="expense-change" checked={expenseChangeKind === 'from'} onChange={() => setExpenseChangeKind('from')} />
                  <span>The amount changed</span>
                </label>
                {expenseChangeKind === 'from' && (
                  <div className="expense-choice-detail">
                    <span className="edit-card-field-label">New amount starts</span>
                    <MonthInput label="New amount starts" value={expenseChangeFrom} onChange={setExpenseChangeFrom} />
                    <span className="edit-card-field-hint">Months before that stay at <span className="money">${expenseSavedAmount!.toLocaleString('en-CA', { minimumFractionDigits: 2 })}</span>.</span>
                  </div>
                )}
                <label className="expense-choice">
                  <input type="radio" name="expense-change" checked={expenseChangeKind === 'fix'} onChange={() => setExpenseChangeKind('fix')} />
                  <span>I entered it wrong</span>
                </label>
              </fieldset>
            )}
            <label className="edit-card-field">
              <span className="edit-card-field-label">Category</span>
              <FilterSelect
                className="filter-pill mapping-category-select"
                value={expenseCategory}
                onChange={setExpenseCategory}
                options={categorySelectOptions}
              />
            </label>
            {!editingExpenseId && (
              <div className="edit-card-field">
                <span className="edit-card-field-label">First payment</span>
                <MonthInput label="First payment" value={expenseStartDate} onChange={setExpenseStartDate} />
              </div>
            )}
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
            <details className="expense-history" key={editingExpenseId ?? 'new'}>
              <summary>Past amounts{editingExpenseId ? ' and start date' : ''}</summary>
              <div className="expense-history-body">
                {editingExpenseId && (
                  <div className="edit-card-field">
                    <span className="edit-card-field-label">
                      <span className="money">${(expenseSavedAmount ?? 0).toLocaleString('en-CA', { minimumFractionDigits: 2 })}</span> started
                    </span>
                    <MonthInput label="Month this amount started" value={expenseStartDate} onChange={setExpenseStartDate} />
                  </div>
                )}
                {expenseEarlier.length > 0 && (
                  <div className="income-earlier-list">
                    <span className="edit-card-field-label">Earlier amounts</span>
                    {expenseEarlier.map((e, i) => (
                      <div key={i} className="income-earlier-row">
                        <label className="edit-card-field">
                          <span className="sr-only">Monthly amount before</span>
                          <input
                            type="number"
                            className="household-input money"
                            placeholder="Monthly amount"
                            min="0"
                            step="0.01"
                            value={e.amount}
                            onChange={(ev) => setExpenseEarlier((xs) => xs.map((x, j) => (j === i ? { ...x, amount: ev.target.value } : x)))}
                          />
                        </label>
                        <label className="edit-card-field">
                          <span className="income-earlier-until">from</span>
                          <MonthInput
                            label="Month this amount started"
                            value={e.from}
                            onChange={(v) => setExpenseEarlier((xs) => xs.map((x, j) => (j === i ? { ...x, from: v } : x)))}
                          />
                        </label>
                        <button
                          type="button"
                          className="income-earlier-remove"
                          aria-label="Remove this earlier amount"
                          title="Remove"
                          onClick={() => setExpenseEarlier((xs) => xs.filter((_, j) => j !== i))}
                        >
                          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  className="btn btn-xs income-earlier-add"
                  onClick={() => setExpenseEarlier((xs) => [...xs, { amount: '', from: '' }])}
                >
                  Add an earlier amount
                </button>
              </div>
            </details>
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
        title={editingBudgetId ? 'Edit budget' : 'Add budget'}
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
        title={editingIncomeId ? 'Edit income' : 'Add income source'}
        description="Monthly take-home income for this person. Add earlier amounts after a raise, so yearly totals use what was earned each month."
      >
        <ModalBodyPanel>
          <div className="edit-card-panel-fields">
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
            <label className="edit-card-field">
              <span className="edit-card-field-label">Monthly amount</span>
              <input
                type="number"
                className="household-input money"
                placeholder="0.00"
                min="0"
                step="0.01"
                value={incomeAmount}
                onChange={(e) => setIncomeAmount(e.target.value)}
              />
            </label>
            {incomeEarlier.length > 0 && (
              <div className="income-earlier-list">
                <span className="edit-card-field-label">Earlier amounts</span>
                {incomeEarlier.map((e, i) => (
                  <div key={i} className="income-earlier-row">
                    <label className="edit-card-field">
                      <span className="sr-only">Monthly amount before</span>
                      <input
                        type="number"
                        className="household-input money"
                        placeholder="Monthly amount"
                        min="0"
                        step="0.01"
                        value={e.amount}
                        onChange={(ev) => setIncomeEarlier((xs) => xs.map((x, j) => (j === i ? { ...x, amount: ev.target.value } : x)))}
                      />
                    </label>
                    <label className="edit-card-field">
                      <span className="income-earlier-until">until</span>
                      <MonthInput
                        label="Last month at this amount"
                        value={e.until}
                        onChange={(v) => setIncomeEarlier((xs) => xs.map((x, j) => (j === i ? { ...x, until: v } : x)))}
                      />
                    </label>
                    <button
                      type="button"
                      className="income-earlier-remove"
                      aria-label="Remove this earlier amount"
                      title="Remove"
                      onClick={() => setIncomeEarlier((xs) => xs.filter((_, j) => j !== i))}
                    >
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                    </button>
                  </div>
                ))}
              </div>
            )}
            <button
              type="button"
              className="btn btn-xs income-earlier-add"
              onClick={() => setIncomeEarlier((xs) => [...xs, { amount: '', until: '' }])}
            >
              Add an earlier amount
            </button>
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

    </>
  );
}
