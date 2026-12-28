import { describe, expect, it } from 'vitest';
import { buildExpenseHistory, expenseAmounts, nextMonth, prevMonth } from './fixedExpenses';
import { fixedAmountInMonth, fixedForMonth, incomeInMonth } from '../components/views/data';
import type { FixedExpense } from '../types';

const rent: FixedExpense = {
  id: 'rent',
  label: 'Rent',
  amount: 2100,
  category: 'Utilities',
  frequency: 'monthly',
  startDate: '2025-01-01',
  // $1,900 through June 2025, $2,000 through Dec 2025, $2,100 since
  earlier: [
    { until: '2025-12', amount: 2000 },
    { until: '2025-06', amount: 1900 },
  ],
};

describe('month helpers', () => {
  it('step across year boundaries', () => {
    expect(nextMonth('2025-12')).toBe('2026-01');
    expect(nextMonth('2026-01')).toBe('2026-02');
    expect(prevMonth('2026-01')).toBe('2025-12');
    expect(prevMonth('2026-10')).toBe('2026-09');
  });
});

describe('expenseAmounts', () => {
  it('lists each amount with the month it started, oldest first', () => {
    expect(expenseAmounts(rent)).toEqual([
      { amount: 1900, from: '2025-01' },
      { amount: 2000, from: '2025-07' },
      { amount: 2100, from: '2026-01' },
    ]);
  });

  it('is just the current amount when there is no history', () => {
    expect(expenseAmounts({ ...rent, earlier: undefined })).toEqual([{ amount: 2100, from: '2025-01' }]);
  });
});

describe('buildExpenseHistory', () => {
  it('round-trips with expenseAmounts', () => {
    const built = buildExpenseHistory(expenseAmounts(rent), null);
    expect(built).toEqual({
      amount: 2100,
      startDate: '2025-01-01',
      endDate: null,
      earlier: [
        { amount: 1900, until: '2025-06' },
        { amount: 2000, until: '2025-12' },
      ],
    });
  });

  it('sorts amounts entered out of order', () => {
    const built = buildExpenseHistory([{ amount: 2100, from: '2026-01' }, { amount: 1900, from: '2025-01' }], null);
    expect(built).toMatchObject({ amount: 2100, startDate: '2025-01-01', earlier: [{ amount: 1900, until: '2025-12' }] });
  });

  it('accepts $0 amounts', () => {
    expect(buildExpenseHistory([{ amount: 0, from: '2026-01' }], null)).toMatchObject({ amount: 0 });
  });

  it('ends a paid-off expense on the last day of its last month, dropping later amounts', () => {
    const built = buildExpenseHistory(expenseAmounts(rent), '2025-09');
    expect(built).toEqual({
      amount: 2000,
      startDate: '2025-01-01',
      endDate: '2025-09-30',
      earlier: [{ amount: 1900, until: '2025-06' }],
    });
    expect(buildExpenseHistory([{ amount: 50, from: '2024-01' }], '2024-02')).toMatchObject({ endDate: '2024-02-29' });
  });

  it('rejects bad input', () => {
    expect(buildExpenseHistory([{ amount: -1, from: '2026-01' }], null)).toHaveProperty('error');
    expect(buildExpenseHistory([{ amount: NaN, from: '2026-01' }], null)).toHaveProperty('error');
    expect(buildExpenseHistory([{ amount: 1, from: 'Jan' }], null)).toHaveProperty('error');
    expect(buildExpenseHistory([{ amount: 1, from: '2026-01' }, { amount: 2, from: '2026-01' }], null)).toHaveProperty('error');
    expect(buildExpenseHistory([{ amount: 1, from: '2026-05' }], '2026-04')).toHaveProperty('error');
  });
});

describe('amounts by month (dashboard)', () => {
  it('uses the earlier amount that covers a month, else the current one', () => {
    expect(fixedAmountInMonth(rent, '2025-03')).toBe(1900);
    expect(fixedAmountInMonth(rent, '2025-06')).toBe(1900);
    expect(fixedAmountInMonth(rent, '2025-07')).toBe(2000);
    expect(fixedAmountInMonth(rent, '2026-02')).toBe(2100);
  });

  it('works the same way for income', () => {
    const pay = { person: 'Alex', amount: 5000, earlier: [{ until: '2025-12', amount: 4500 }] };
    expect(incomeInMonth(pay, '2025-12')).toBe(4500);
    expect(incomeInMonth(pay, '2026-01')).toBe(5000);
  });

  it('includes only expenses active that month, at that month’s amount, and leaves out $0 months', () => {
    const gym: FixedExpense = { id: 'gym', label: 'Gym', amount: 40, category: 'Health', frequency: 'monthly', startDate: '2026-03-15', endDate: '2026-06-30' };
    const paused: FixedExpense = { id: 'p', label: 'Paused', amount: 10, category: 'Other', frequency: 'monthly', startDate: '2025-01-01', earlier: [{ until: '2026-04', amount: 0 }] };
    const all = [rent, gym, paused];
    expect(fixedForMonth(all, '2026-02').map((e) => [e.label, e.amount])).toEqual([['Rent', 2100]]);
    expect(fixedForMonth(all, '2026-03').map((e) => e.label)).toEqual(['Rent', 'Gym']);
    expect(fixedForMonth(all, '2026-07').map((e) => [e.label, e.amount])).toEqual([['Rent', 2100], ['Paused', 10]]);
    expect(fixedForMonth(all, '2025-03').map((e) => [e.label, e.amount])).toEqual([['Rent', 1900]]);
  });
});
