import { describe, expect, it } from 'vitest';
import { addDaysIso, cycleProgress, sameDayIn, shortDay } from './cycle';

describe('cycle', () => {
  it('counts days in and left', () => {
    expect(cycleProgress('2026-05-04', '2026-06-03', '2026-05-04')).toEqual({ ended: false, daysLeft: 30, daysIn: 1 });
    expect(cycleProgress('2026-05-04', '2026-06-03', '2026-06-03')).toEqual({ ended: false, daysLeft: 0, daysIn: 31 });
    expect(cycleProgress('2026-05-04', '2026-06-03', '2026-06-09')).toEqual({ ended: true, daysLeft: 0, daysIn: 31 });
  });

  it('finds the same point in an earlier cycle', () => {
    expect(sameDayIn('2026-04-04', 1)).toBe('2026-04-04');
    expect(sameDayIn('2026-04-04', 26)).toBe('2026-04-29');
    expect(addDaysIso('2026-12-30', 5)).toBe('2027-01-04');
  });

  it('writes short dates', () => {
    expect(shortDay('2027-01-03')).toBe('Jan 3');
  });
});
