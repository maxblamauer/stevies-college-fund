import { describe, expect, it } from 'vitest';
import { recheckStatement, type SavedLine, type StatementLine } from './recheck';

const line = (transDate: string, description: string, amount: number, isCredit = false): StatementLine =>
  ({ transDate, postingDate: transDate, description, amount, isCredit });
let n = 0;
const saved = (l: StatementLine): SavedLine => ({ id: `t${++n}`, ...l });

describe('recheckStatement', () => {
  it('leaves matching lines alone', () => {
    const l = line('2026-02-03', 'NO FRILLS #3121 HAMILTON ON', 45.67);
    expect(recheckStatement([saved(l)], [l])).toMatchObject({ same: 1, corrected: [], missing: [], extra: [] });
  });

  it('corrects a foreign purchase that was saved with part of the exchange rate as its amount', () => {
    const old = saved(line('2026-02-03', 'MXN 250@', 0.07));
    const now = line('2026-02-03', 'TACO STAND CANCUN', 19.28);
    const r = recheckStatement([old], [now]);
    expect(r.same).toBe(0);
    expect(r.corrected).toEqual([{ id: old.id, from: { description: 'MXN 250@', amount: 0.07 }, to: now }]);
    expect(r.missing).toEqual([]);
  });

  it('adds lines that were missed, including a second identical purchase', () => {
    const coffee = line('2026-02-04', 'COFFEE PLACE #1', 4.5);
    const fries = line('2026-02-05', 'NEW YORK FRIES TORONTO ON', 12);
    const r = recheckStatement([saved(coffee)], [coffee, coffee, fries]);
    expect(r.same).toBe(1);
    expect(r.missing).toEqual([coffee, fries]);
  });

  it('reports saved lines that aren’t on the statement, without touching them', () => {
    const stray = saved(line('2026-02-06', 'SOMETHING ADDED BY HAND', 9.99));
    const r = recheckStatement([stray], []);
    expect(r.extra).toEqual([stray]);
  });

  it('doesn’t treat a different store on the same day as a correction', () => {
    const a = saved(line('2026-02-07', 'BOOK SHOP', 20));
    const b = line('2026-02-07', 'GAS STATION', 50);
    const r = recheckStatement([a], [b]);
    expect(r.corrected).toEqual([]);
    expect(r.missing).toEqual([b]);
    expect(r.extra).toEqual([a]);
  });
});
