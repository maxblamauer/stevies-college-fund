import { describe, expect, it } from 'vitest';
import { runningTotal, type Period, type ViewTxn } from './data';

const txn = (statementId: string, transDate: string, amount: number): ViewTxn => ({
  statementId, transDate, amount, category: 'Groceries', cardholder: 'A', description: 'SHOP',
});

describe('runningTotal', () => {
  it('counts one card day by day from its first day', () => {
    const p: Period = { key: '2026-06', label: '', longLabel: '', statementIds: ['a'], start: '2026-06-01', end: '2026-06-30', total: 0, refunds: 0 };
    const run = runningTotal([txn('a', '2026-06-01', 10), txn('a', '2026-06-03', 5)], p);
    expect(run).toHaveLength(30);
    expect(run.slice(0, 3)).toEqual([10, 10, 15]);
  });

  it('counts a month of two cards by each card’s own cycle day, so it is no longer than a cycle', () => {
    const p: Period = {
      key: '2026-06', label: '', longLabel: '', statementIds: ['a', 'b'],
      start: '2026-05-16', end: '2026-06-30', total: 0, refunds: 0,
      cycles: { a: { start: '2026-06-01', end: '2026-06-30' }, b: { start: '2026-05-16', end: '2026-06-15' } },
    };
    const run = runningTotal([txn('a', '2026-06-01', 10), txn('b', '2026-05-16', 20), txn('b', '2026-05-17', 1)], p);
    expect(run).toHaveLength(31);
    expect(run.slice(0, 2)).toEqual([30, 31]);
    expect(run[30]).toBe(31);
  });
});
