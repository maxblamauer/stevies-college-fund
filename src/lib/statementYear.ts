/**
 * Year scoping: every statement belongs to exactly one year, and every transaction
 * belongs to its statement's year. The year honours the "statement month offset"
 * setting — with offset -1, a Jan 3 2026 statement counts as Dec 2025 spending,
 * so it lands in 2025.
 */

/** Year (YYYY) a statement belongs to, after applying the month offset. */
export function statementYear(statementDate: string, offset: number): string {
  if (!/^\d{4}-\d{2}/.test(statementDate)) return '';
  const y = parseInt(statementDate.slice(0, 4), 10);
  const m = parseInt(statementDate.slice(5, 7), 10) - 1 + offset;
  return String(y + Math.floor(m / 12));
}

/** statementId → year */
export function buildStatementYearMap(
  statements: { id: string; statementDate: string }[],
  offset: number,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const s of statements) map.set(s.id, statementYear(s.statementDate, offset));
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
export function availableStatementYears(
  statements: { statementDate: string }[],
  offset: number,
): string[] {
  return Array.from(new Set(statements.map((s) => statementYear(s.statementDate, offset)).filter(Boolean)))
    .sort()
    .reverse();
}
