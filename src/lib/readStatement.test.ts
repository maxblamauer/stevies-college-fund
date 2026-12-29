import { describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ getDocument: vi.fn(), GlobalWorkerOptions: {} }));
vi.mock('../firebase', () => ({ functions: {} }));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));

import { pickReading } from './readStatement';
import type { TotalsCheck } from './parser';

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
