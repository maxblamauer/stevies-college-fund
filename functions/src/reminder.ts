/**
 * The cycle-end reminder: once a card's billing cycle (built from purchase alerts) has ended,
 * one email to the household saying how many purchases still need a look, and how to close the month.
 */
import { addDays } from './alerts';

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

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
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
    `Turn this email off in Settings › Household: ${appUrl}#settings/household`,
  ].join('\n');
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f4ef;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#2b2b2b">
<div style="max-width:480px;margin:0 auto;background:#fff;border-radius:12px;padding:24px">
<h1 style="font-size:20px;margin:0 0 4px">Your ${esc(month)} statement period has ended</h1>
<p style="margin:0 0 16px;color:#777;font-size:14px">${esc(dates)}${esc(card)}</p>
<p style="margin:0 0 8px;font-size:15px"><strong>${esc(status)}</strong></p>
<p style="margin:0 0 20px;font-size:15px">${esc(next)}</p>
<a href="${esc(appUrl)}" style="display:inline-block;background:#2b2b2b;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px">Open Stevies College Fund</a>
<p style="margin:24px 0 0;color:#999;font-size:12px">Turn this email off in <a href="${esc(appUrl)}#settings/household" style="color:#999">Settings › Household</a>.</p>
</div></body></html>`;
  return { subject, text, html };
}
