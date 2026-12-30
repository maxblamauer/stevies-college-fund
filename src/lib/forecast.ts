/**
 * Month-end forecast: where this statement is heading at its current pace, and which budgets it will pass.
 * The server keeps the same rules in functions/src/notices.ts (its tests check that the two agree).
 */

/** Before a week in, one big purchase swings the guess too far to be useful */
export const FORECAST_AFTER_DAYS = 7;

/** Where spending ends if the rest of the period goes like the days so far; null while it's too early to say */
export function projectTotal(spent: number, daysIn: number, days: number): number | null {
  if (days <= 0 || daysIn < FORECAST_AFTER_DAYS) return null;
  return Math.round((spent / Math.min(daysIn, days)) * days * 100) / 100;
}

export interface ForecastSpend { category: string; amount: number; isCredit?: boolean; reimbursed?: boolean; partialPayAmount?: number | null }
export interface BudgetForecast { category: string; spent: number; projected: number; limit: number }

/** What was actually paid: nothing for a refund or a full reimbursement, the paid share of a partial one */
const paid = (t: ForecastSpend) =>
  (t.isCredit || t.reimbursed ? 0 : t.partialPayAmount != null && t.partialPayAmount > 0 ? t.partialPayAmount : t.amount);

/**
 * Budgets this period's pace will take past their limit, furthest over first.
 * A budget can be a category or a whole group ("Food & Dining"), so `group` maps a category to its group.
 */
export function budgetForecasts(
  goals: { category: string; limit: number }[],
  txns: ForecastSpend[],
  daysIn: number,
  days: number,
  group: (category: string) => string,
): BudgetForecast[] {
  const out: BudgetForecast[] = [];
  for (const g of goals) {
    if (!(g.limit > 0)) continue;
    const spent = Math.round(txns.filter((t) => t.category === g.category || group(t.category) === g.category).reduce((s, t) => s + paid(t), 0) * 100) / 100;
    const projected = projectTotal(spent, daysIn, days);
    if (projected !== null && projected > g.limit) out.push({ category: g.category, spent, projected, limit: g.limit });
  }
  return out.sort((a, b) => b.projected - b.limit - (a.projected - a.limit));
}
