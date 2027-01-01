import { describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ getDocument: vi.fn(), GlobalWorkerOptions: {} }));
vi.mock('../firebase', () => ({ functions: {} }));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));

import { pickReading, provedItself } from './readStatement';
import { checkTotals, type ParsedStatement, type TotalsCheck } from './parser';

const check = (statement: number, found: number): TotalsCheck =>
  ({ purchases: { statement, found }, credits: null, ok: statement === found });

describe('pickReading', () => {
  it('uses Claude’s reading when it is closer to the statement’s totals', () => {
    expect(pickReading(check(100, 90), 9, check(100, 100), 10)).toBe('claude');
  });

  it('keeps the app’s reading when Claude does no better', () => {
    expect(pickReading(check(100, 90), 9, check(100, 80), 8)).toBe('app');
    expect(pickReading(check(100, 90), 9, check(100, 90), 9)).toBe('app');
  });

  it('uses Claude’s reading when the app found nothing', () => {
    const none: TotalsCheck = { purchases: null, credits: null, ok: true };
    expect(pickReading(none, 0, none, 12)).toBe('claude');
  });
});

describe('provedItself: the app’s reading is kept only when it could check itself', () => {
  const line = { transDate: '2026-06-04', postingDate: '2026-06-05', description: 'OUTDOOR STORE', amount: 140, isCredit: false, cardholder: 'Primary', category: 'Other', confirmed: false };
  const full: ParsedStatement = { statementDate: '2026-06-30', periodStart: '2026-06-01', periodEnd: '2026-06-30', totalBalance: 140, transactions: [line], totals: { purchases: 140 } };
  const proved = (p: ParsedStatement) => provedItself(p, checkTotals(p));

  it('trusts a reading that adds up to totals it found, with the period', () => {
    expect(proved(full)).toBe(true);
  });

  it('doesn’t trust one with no totals to check against, even though nothing disagrees', () => {
    const p = { ...full, totals: undefined };
    expect(checkTotals(p).ok).toBe(true);
    expect(proved(p)).toBe(false);
  });

  it('doesn’t trust one without the billing period, or a joint card it couldn’t split', () => {
    expect(proved({ ...full, periodStart: '' })).toBe(false);
    expect(proved({ ...full, unsplit: true })).toBe(false);
  });

  it('doesn’t trust one that doesn’t add up, or found nothing', () => {
    expect(proved({ ...full, totals: { purchases: 200 } })).toBe(false);
    expect(proved({ ...full, transactions: [] })).toBe(false);
  });
});

describe('pickReading when the app couldn’t check itself', () => {
  it('takes Claude’s on a tie', () => {
    expect(pickReading(check(100, 100), 9, check(100, 100), 10, false)).toBe('claude');
  });

  it('still keeps the app’s when Claude’s is further off, or Claude found nothing', () => {
    expect(pickReading(check(100, 100), 9, check(100, 80), 8, false)).toBe('app');
    expect(pickReading(check(100, 100), 9, check(100, 100), 0, false)).toBe('app');
  });
});
