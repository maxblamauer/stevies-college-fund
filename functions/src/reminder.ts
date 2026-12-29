/**
 * The cycle-end reminder: once a card's billing cycle (built from purchase alerts) has ended,
 * one email to the household saying how many purchases still need a look, and how to close the month.
 */
import { addDays } from './alerts';
import { block, emailShell, heading, para } from './emailShell';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_MS = 86_400_000;

/** Too long after the cycle ended, a reminder is more noise than help */
export const REMIND_WITHIN_DAYS = 7;

export interface LiveCycle {
  periodStart: string;
  periodEnd: string;
  remindedAt?: unknown;
}

/** Due from the day after the cycle ends, for a week, and only once. `today` is Toronto's calendar day. */
export function reminderDue(cycle: LiveCycle, today: string): boolean {
  if (cycle.remindedAt) return false;
  return today > cycle.periodEnd && today <= addDays(cycle.periodEnd, REMIND_WITHIN_DAYS);
}

/** The month the spending belongs to: where the middle of the cycle falls (as the dashboard names it). */
export function cycleMonthName(periodStart: string, periodEnd: string): string {
  const start = Date.parse(`${periodStart}T12:00:00Z`);
  const end = Date.parse(`${periodEnd}T12:00:00Z`);
  const mid = new Date(start + Math.round((end - start) / DAY_MS / 2) * DAY_MS);
  return MONTHS[mid.getUTCMonth()];
}

export interface ReminderInput {
  periodStart: string;
  periodEnd: string;
  purchases: number;
  toReview: number;
  cardName?: string;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const shortDate = (day: string) => `${MONTHS[+day.slice(5, 7) - 1].slice(0, 3)} ${+day.slice(8, 10)}`;

export function renderReminder(r: ReminderInput, appUrl: string): { subject: string; text: string; html: string } {
  const month = cycleMonthName(r.periodStart, r.periodEnd);
  const card = r.cardName ? ` (${r.cardName})` : '';
  const subject = `Your ${month} statement period has ended`;
  const dates = `${shortDate(r.periodStart)} – ${shortDate(r.periodEnd)}`;
  const status = r.toReview > 0
    ? `${plural(r.toReview, 'purchase')} still need${r.toReview === 1 ? 's' : ''} a category.`
    : `All ${plural(r.purchases, 'purchase')} are confirmed.`;
  const next = r.toReview > 0
    ? 'Confirm them, then close the statement to add it to your dashboard totals. Or upload the statement to check it against the bank.'
    : 'Close the statement to add it to your dashboard totals, or upload the statement to check it against the bank.';
  const text = [
    `Your ${month} statement period${card} has ended (${dates}).`,
    '',
    status,
    next,
    '',
    appUrl,
    '',
    `Turn it off in Settings › Emails: ${appUrl}#settings/emails`,
  ].join('\n');
  const html = emailShell({
    appUrl,
    subject,
    preheader: status,
    body: block(heading(subject, `${dates}${card}`)) + block(para(status, true), 20) + block(para(next), 8),
    footer: 'You get this because it’s on for you.',
  });
  return { subject, text, html };
}
