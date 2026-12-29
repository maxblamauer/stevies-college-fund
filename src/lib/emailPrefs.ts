/**
 * Which emails each person gets. Mirrors wantsEmail in functions/src/notices.ts (the server decides who
 * is sent what); kept here so Settings shows the same answer.
 */
export type EmailKind =
  | 'summary'
  | 'statementEnded'
  | 'largePurchase'
  | 'budget'
  | 'weekly'
  | 'subscriptions'
  | 'reimbursements'
  | 'alertsStopped'
  | 'yearReview';

export function wantsEmail(kind: EmailKind, memberEmails: unknown, household: { summaryEmail?: unknown; cycleReminder?: unknown }): boolean {
  const own = memberEmails && typeof memberEmails === 'object' ? (memberEmails as Record<string, unknown>)[kind] : undefined;
  if (typeof own === 'boolean') return own;
  if (kind === 'summary') return household.summaryEmail === true;
  if (kind === 'statementEnded') return household.cycleReminder !== false;
  if (kind === 'yearReview') return wantsEmail('summary', memberEmails, household);
  return kind === 'alertsStopped';
}

export const DEFAULT_LARGE_PURCHASE = 250;
