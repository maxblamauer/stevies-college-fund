import { reconcileBillingPeriod } from './statementPeriod';

/**
 * Every statement counts as one month of spending: the calendar month that holds
 * most of its billing-period days. A Dec 4 – Jan 3 statement is December spending,
 * a Nov 21 – Dec 20 statement is too. On a tie the earlier month wins. Without a
 * usable billing period the statement date's month is used.
 *
 * A household can instead group statements by the month they're paid: the month after the
 * spending month, when the bill comes due (a Dec 4 – Jan 3 statement is paid in January).
 *
 * The year a statement (and every purchase on it) belongs to is the year of that month.
 */

/** Which month a statement counts in: when the money was spent, or when the bill is paid. */
export type MonthBasis = 'spent' | 'paid';

export function asMonthBasis(value: unknown): MonthBasis {
  return value === 'paid' ? 'paid' : 'spent';
}

export interface StatementDates {
  statementDate: string;
  periodStart?: string;
  periodEnd?: string;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;
// A billing period longer than this is a parsing mistake, not a real cycle
const MAX_PERIOD_DAYS = 62;

const utc = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));

/** Month a statement counts in as 'YYYY-MM', or '' when it has no usable dates. */
export function spendingMonth(s: StatementDates, basis: MonthBasis = 'spent'): string {
  const month = monthSpent(s);
  return basis === 'paid' && month ? nextMonth(month) : month;
}

function nextMonth(month: string): string {
  const y = +month.slice(0, 4);
  const m = +month.slice(5, 7);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

function monthSpent(s: StatementDates): string {
  if (s.periodStart && s.periodEnd) {
    const { periodStart, periodEnd } = reconcileBillingPeriod(s.periodStart, s.periodEnd);
    if (ISO_DAY.test(periodStart) && ISO_DAY.test(periodEnd)) {
      const start = utc(periodStart);
      const end = utc(periodEnd);
      if (end >= start && (end - start) / DAY_MS < MAX_PERIOD_DAYS) {
        const days = new Map<string, number>();
        for (let t = start; t <= end; t += DAY_MS) {
          const key = new Date(t).toISOString().slice(0, 7);
          days.set(key, (days.get(key) ?? 0) + 1);
        }
        let best = '';
        for (const [key, n] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
          if (!best || n > days.get(best)!) best = key;
        }
        return best;
      }
    }
  }
  return /^\d{4}-\d{2}/.test(s.statementDate) ? s.statementDate.slice(0, 7) : '';
}

/** Year (YYYY) a statement belongs to. */
export function spendingYear(s: StatementDates, basis: MonthBasis = 'spent'): string {
  return spendingMonth(s, basis).slice(0, 4);
}

/** statementId → year */
export function buildStatementYearMap(
  statements: (StatementDates & { id: string })[],
  basis: MonthBasis = 'spent',
): Map<string, string> {
  const map = new Map<string, string>();
  for (const s of statements) map.set(s.id, spendingYear(s, basis));
  return map;
}

/** Year a transaction belongs to: its statement's year, falling back to its own date. */
export function transactionYear(
  t: { statementId?: string; transDate?: string },
  yearByStatement: Map<string, string>,
): string {
  const fromStmt = t.statementId ? yearByStatement.get(t.statementId) : undefined;
  if (fromStmt) return fromStmt;
  return t.transDate && /^\d{4}/.test(t.transDate) ? t.transDate.slice(0, 4) : '';
}

/** Sorted (newest first) distinct years across statements. */
export function availableStatementYears(statements: StatementDates[], basis: MonthBasis = 'spent'): string[] {
  return Array.from(new Set(statements.map((s) => spendingYear(s, basis)).filter(Boolean))).sort().reverse();
}

function parts(month: string): [number, number] | null {
  if (!/^\d{4}-\d{2}$/.test(month)) return null;
  return [+month.slice(0, 4), +month.slice(5, 7) - 1];
}

/** 'YYYY-MM' → "Dec 2026" */
export function monthLabel(month: string): string {
  const p = parts(month);
  return p ? `${MONTHS_SHORT[p[1]]} ${p[0]}` : month;
}

/** 'YYYY-MM' → "Dec '26" */
export function monthAxisLabel(month: string): string {
  const p = parts(month);
  return p ? `${MONTHS_SHORT[p[1]]} '${String(p[0]).slice(-2)}` : month;
}

/** 'YYYY-MM' → "December 2026" */
export function monthFullLabel(month: string): string {
  const p = parts(month);
  return p ? `${MONTHS_LONG[p[1]]} ${p[0]}` : month;
}

/** Statement picker label: "Dec 2026 · Dec 4–Jan 3" */
export function statementDropdownLabel(s: StatementDates & { status?: string }, basis: MonthBasis = 'spent'): string {
  const prefix = monthLabel(spendingMonth(s, basis));
  const range = statementRangeLabel(s);
  return range ? `${prefix} · ${range}` : prefix;
}

/** Just the statement's days: "Dec 4–Jan 3", "in progress", or '' when its period isn't known */
export function statementRangeLabel(s: StatementDates & { status?: string }): string {
  if (s.status === 'in-progress') return 'in progress';
  if (!s.periodStart || !s.periodEnd) return '';
  const r = reconcileBillingPeriod(s.periodStart, s.periodEnd);
  const short = (iso: string) => {
    const p = parts(iso.slice(0, 7));
    return p && ISO_DAY.test(iso) ? `${MONTHS_SHORT[p[1]]} ${+iso.slice(8, 10)}` : iso;
  };
  return `${short(r.periodStart)}–${short(r.periodEnd)}`;
}
