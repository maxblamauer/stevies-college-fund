import { describe, expect, it } from 'vitest';
import { budgetForecasts, projectTotal } from './forecast';

const group = (c: string) => (c === 'Coffee' || c === 'Restaurants' ? 'Food & Dining' : c);

describe('projectTotal', () => {
  it('waits a week before guessing', () => {
    expect(projectTotal(300, 6, 30)).toBeNull();
    expect(projectTotal(300, 10, 30)).toBe(900);
  });
  it('never projects past the end of the period', () => {
    expect(projectTotal(900, 35, 30)).toBe(900);
  });
});

describe('budgetForecasts', () => {
  const txns = [
    { category: 'Coffee', amount: 60 },
    { category: 'Restaurants', amount: 140 },
    { category: 'Groceries', amount: 200 },
    { category: 'Groceries', amount: 50, reimbursed: true },
    { category: 'Groceries', amount: 30, isCredit: true },
  ];
  it('finds budgets heading over, by category or by group, furthest over first', () => {
    const out = budgetForecasts(
      [{ category: 'Food & Dining', limit: 400 }, { category: 'Groceries', limit: 500 }, { category: 'Coffee', limit: 100 }],
      txns, 10, 30, group,
    );
    expect(out.map((f) => f.category)).toEqual(['Food & Dining', 'Groceries', 'Coffee']);
    expect(out[0]).toEqual({ category: 'Food & Dining', spent: 200, projected: 600, limit: 400 });
  });
  it('leaves out budgets on track, and everything before a week in', () => {
    expect(budgetForecasts([{ category: 'Groceries', limit: 900 }], txns, 10, 30, group)).toEqual([]);
    expect(budgetForecasts([{ category: 'Groceries', limit: 100 }], txns, 3, 30, group)).toEqual([]);
  });
});
