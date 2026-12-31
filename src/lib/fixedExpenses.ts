import type { FixedExpense, IncomeSource } from '../types';
import { incomeInMonth as payrollIncomeInMonth } from '../../functions/src/payroll';

/* ── Editing an expense ── */

const isMonth = (key: string) => /^\d{4}-\d{2}$/.test(key);

/** The month after 'YYYY-MM' */
export function nextMonth(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** The month before 'YYYY-MM' */
export function prevMonth(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** This month as 'YYYY-MM', in local time */
export function thisMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Each amount an expense has had and the month it started ('YYYY-MM'), oldest first. The last one is the current amount. */
export function expenseAmounts(e: FixedExpense): { amount: number; from: string }[] {
  const past = [...(e.earlier ?? [])].sort((a, b) => a.until.localeCompare(b.until));
  const starts = [e.startDate.slice(0, 7), ...past.map((x) => nextMonth(x.until))];
  return [...past.map((x) => x.amount), e.amount].map((amount, i) => ({ amount, from: starts[i] }));
}

/**
 * Turn a list of amounts and start months into what gets stored. With a last payment month, amounts that
 * would only start after it are dropped, so the expense ends on what was really being paid.
 */
export function buildExpenseHistory(
  amounts: { amount: number; from: string }[],
  lastMonth: string | null,
): { error: string } | { amount: number; startDate: string; endDate: string | null; earlier: { until: string; amount: number }[] } {
  if (amounts.some((a) => !Number.isFinite(a.amount) || a.amount < 0 || !isMonth(a.from))) {
    return { error: 'Each amount needs a number (0 is fine) and the month it started.' };
  }
  const sorted = [...amounts].sort((a, b) => a.from.localeCompare(b.from));
  if (sorted.some((a, i) => i > 0 && a.from === sorted[i - 1].from)) {
    return { error: 'Two amounts start in the same month. Change one of the months or remove one.' };
  }
  if (lastMonth !== null && !isMonth(lastMonth)) return { error: 'Pick the month of the last payment.' };
  const kept = lastMonth ? sorted.filter((a) => a.from <= lastMonth) : sorted;
  if (!kept.length) return { error: 'The last payment is before this expense started.' };

  const current = kept[kept.length - 1];
  let endDate: string | null = null;
  if (lastMonth) {
    const [y, m] = lastMonth.split('-').map(Number);
    endDate = `${lastMonth}-${new Date(y, m, 0).getDate()}`;
  }
  return {
    amount: current.amount,
    startDate: `${kept[0].from}-01`,
    endDate,
    earlier: kept.slice(0, -1).map((a, i) => ({ amount: a.amount, until: prevMonth(kept[i + 1].from) })),
  };
}

/** Whether a fixed expense has stopped, is on its last payments, has yet to start, or is being paid this month */
export function expenseStatus(e: FixedExpense): 'ended' | 'ending' | 'planned' | 'current' {
  const month = thisMonth();
  if (e.endDate && e.endDate.slice(0, 7) < month) return 'ended';
  if (e.startDate.slice(0, 7) > month) return 'planned';
  // Paid off or cancelled, with the last payment this month or later
  if (e.endDate) return 'ending';
  return 'current';
}

/* ── Amounts in a month ── */

/**
 * A person's take-home income in a month ('YYYY-MM'): from their first paystub on, that month's
 * paycheques; before that (or with no paystubs) the earlier amount that covers it, otherwise today's.
 */
export function incomeInMonth(source: IncomeSource, key: string): number {
  return payrollIncomeInMonth(source, key);
}

/** What a fixed expense cost in a month ('YYYY-MM'): the earlier amount that covers it, otherwise today's. */
export function fixedAmountInMonth(expense: FixedExpense, key: string): number {
  const covering = (expense.earlier ?? []).filter((e) => e.until >= key).sort((a, b) => a.until.localeCompare(b.until));
  return covering.length ? covering[0].amount : expense.amount;
}

/** Fixed expenses that apply in a YYYY-MM month, each with the amount it cost that month. */
export function fixedForMonth(expenses: FixedExpense[], key: string): FixedExpense[] {
  const start = `${key}-01`;
  const end = `${key}-31`;
  return expenses
    .filter((e) => e.startDate <= end && (!e.endDate || e.endDate >= start))
    .map((e) => (e.earlier?.length ? { ...e, amount: fixedAmountInMonth(e, key) } : e))
    .filter((e) => e.amount !== 0); // a month at $0 has nothing to show
}
