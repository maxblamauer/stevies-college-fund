import { describe, expect, it } from 'vitest';
import { reconcile, type LivePurchase, type StatementLine } from './reconcile';

const live = (transDate: string, amount: number, description: string, over: Partial<LivePurchase> = {}): LivePurchase => ({
  transDate, amount, description, category: 'Other', confirmed: false, ...over,
});
const line = (transDate: string, amount: number, description: string, over: Partial<StatementLine> = {}): StatementLine => ({
  transDate, amount, description, isCredit: false, category: 'Other', confirmed: false, ...over,
});

describe('reconcile', () => {
  it('matches the same amount within a few days and keeps the statement’s line', () => {
    const r = reconcile(
      [live('2026-12-10', 45.2, 'Costco Burlington')],
      [line('2026-12-11', 45.2, 'COSTCO WHOLESALE W534', { category: 'Groceries', confirmed: true })],
    );
    expect(r.summary.matched).toBe(1);
    expect(r.lines[0]).toMatchObject({ description: 'COSTCO WHOLESALE W534', category: 'Groceries' });
    expect(r.summary.changed).toEqual([]);
  });

  it('keeps a category someone fixed and a reimbursement', () => {
    const r = reconcile(
      [live('2026-12-10', 80, 'Vet clinic', { category: 'Pets', confirmed: true, reimbursed: true })],
      [line('2026-12-10', 80, 'VET CLINIC 123', { category: 'Health' })],
    );
    expect(r.lines[0]).toMatchObject({ category: 'Pets', confirmed: true, reimbursed: true });
    expect(r.summary.kept).toBe(1);
  });

  it('matches a restaurant bill that grew with the tip', () => {
    const r = reconcile([live('2026-12-12', 66.53, 'YE OLDE SQUIRE')], [line('2026-12-13', 79.84, 'YE OLDE SQUIRE BURLINGTON ON')]);
    expect(r.summary.matched).toBe(1);
    expect(r.summary.changed).toEqual([{ description: 'YE OLDE SQUIRE BURLINGTON ON', from: 66.53, to: 79.84 }]);
  });

  it('matches a $1 gas hold to the real charge', () => {
    const r = reconcile([live('2026-12-14', 1, 'SHELL C12345')], [line('2026-12-15', 58.4, 'SHELL C12345 OAKVILLE ON')]);
    expect(r.summary.changed).toEqual([{ description: 'SHELL C12345 OAKVILLE ON', from: 1, to: 58.4 }]);
  });

  it('reports charges that never went through, and what only the statement had', () => {
    const r = reconcile(
      [live('2026-12-10', 20, 'COFFEE'), live('2026-12-11', 300, 'HOTEL HOLD')],
      [
        line('2026-12-10', 20, 'COFFEE SHOP'),
        line('2026-12-20', 0.99, 'APP STORE'),
        line('2026-12-21', 42.1, 'RETURN', { isCredit: true }),
        line('2026-12-22', 1500, 'PAYMENT THANK YOU', { isCredit: true, category: 'Payment' }),
      ],
    );
    expect(r.summary.matched).toBe(1);
    expect(r.summary.notCharged).toEqual([{ description: 'HOTEL HOLD', amount: 300 }]);
    expect(r.summary.statementOnly).toEqual({ refunds: 1, refundTotal: 42.1, other: 1 });
    expect(r.lines).toHaveLength(4);
  });

  it('pairs two identical purchases one to one', () => {
    const r = reconcile(
      [live('2026-12-10', 5, 'TIM HORTONS'), live('2026-12-12', 5, 'TIM HORTONS')],
      [line('2026-12-10', 5, 'TIM HORTONS #1'), line('2026-12-12', 5, 'TIM HORTONS #1')],
    );
    expect(r.summary.matched).toBe(2);
    expect(r.summary.notCharged).toEqual([]);
  });

  it('doesn’t match a refund to a purchase, or a far-off date', () => {
    const r = reconcile(
      [live('2026-12-01', 30, 'STORE')],
      [line('2026-12-01', 30, 'STORE', { isCredit: true }), line('2026-12-20', 30, 'STORE')],
    );
    expect(r.summary.matched).toBe(0);
  });

  it('changes nothing when there were no alerts', () => {
    const lines = [line('2026-12-10', 20, 'COFFEE')];
    const r = reconcile([], lines);
    expect(r.lines).toEqual(lines);
    expect(r.summary.matched).toBe(0);
  });
});
