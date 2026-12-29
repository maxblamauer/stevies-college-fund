import { expect, it } from 'vitest';
import { BASE_PARENTS } from './categoryGroups';
import { CATEGORY_COLORS } from './appearance';
import { spendingMonth } from './spendingMonth';
import { BUILT_IN_GROUPS, CATEGORY_COLORS as EMAIL_COLORS, statementMonth } from '../../functions/src/summary';

// The summary email (functions/) keeps its own copies of these rules

it('groups categories the same way as the app', () => {
  expect(BUILT_IN_GROUPS).toEqual(BASE_PARENTS);
});

it('works out statement months the same way as the app', () => {
  const cases = [
    { statementDate: '2026-01-03', periodStart: '2025-12-04', periodEnd: '2026-01-03' },
    { statementDate: '2026-01-03', periodStart: '2026-12-04', periodEnd: '2026-01-03' },
    { statementDate: '2025-12-20', periodStart: '2025-11-21', periodEnd: '2025-12-20' },
    { statementDate: '2025-12-15', periodStart: '2025-11-16', periodEnd: '2025-12-15' },
    { statementDate: '2026-03-31', periodStart: '2026-03-01', periodEnd: '2026-03-31' },
    { statementDate: '2026-04-03' },
    { statementDate: '2026-04-03', periodStart: 'junk', periodEnd: '2026-04-03' },
    { statementDate: '2026-04-03', periodStart: '2025-04-04', periodEnd: '2026-04-03' },
    { statementDate: '' },
  ];
  for (const s of cases) {
    for (const basis of ['spent', 'paid'] as const) {
      expect(statementMonth(s, basis), JSON.stringify([s, basis])).toBe(spendingMonth(s, basis));
    }
  }
});

it('colours categories the same way as the app', () => {
  expect(EMAIL_COLORS).toEqual(CATEGORY_COLORS);
});
