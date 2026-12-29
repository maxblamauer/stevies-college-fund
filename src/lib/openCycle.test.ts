import { describe, expect, it } from 'vitest';
import { cycleFor, openStatementId } from './openCycle';

describe('cycleFor (same rule as purchase alerts)', () => {
  it('runs from the day after the last statement to the same day next month', () => {
    expect(cycleFor('2026-12-20', '2026-12-29')).toEqual({ periodStart: '2026-12-21', periodEnd: '2027-01-20' });
  });
  it('skips ahead when the last statement is more than a cycle back', () => {
    expect(cycleFor('2026-10-20', '2026-12-29')).toEqual({ periodStart: '2026-12-21', periodEnd: '2027-01-20' });
  });
  it('is null for a day already on the last statement', () => {
    expect(cycleFor('2026-12-20', '2026-12-20')).toBeNull();
  });
  it('uses the calendar month for a card with no statement yet', () => {
    expect(cycleFor(null, '2026-12-29')).toEqual({ periodStart: '2026-12-01', periodEnd: '2026-12-31' });
  });
  it('names the statement like alerts do', () => {
    expect(openStatementId('bmo', { periodStart: '2026-12-21', periodEnd: '2027-01-20' })).toBe('live_bmo_2026-12-21');
  });
});

describe('stays in step with purchase alerts', () => {
  it('gives the same cycle as functions/src/alerts.ts for every day of two years', async () => {
    // A path in a variable: the app's type-check stays out of the functions code (it needs Node's types)
    const path = '../../functions/src/alerts';
    const { cycleFor: alertsCycleFor } = (await import(/* @vite-ignore */ path)) as { cycleFor: typeof cycleFor };
    const ends = [null, '2026-01-31', '2026-02-28', '2026-06-15', '2026-12-20', '2026-12-31'];
    for (const end of ends) {
      for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2028, 0, 1); t += 86400000) {
        const day = new Date(t).toISOString().slice(0, 10);
        expect(cycleFor(end, day), `${end} ${day}`).toEqual(alertsCycleFor(end, day));
      }
    }
  });
});
