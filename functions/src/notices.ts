/**
 * The household's emails besides the monthly summary: who wants each one, when each is due, and what it says.
 * Pure functions, so they can be tested without a database; mail.ts loads the data and sends.
 */
import { addDays } from './alerts';
import { tidyDescription } from './summary';

export type EmailKind =
  | 'summary'
  | 'statementEnded'
  | 'largePurchase'
  | 'budget'
  | 'weekly'
  | 'subscriptions'
  | 'reimbursements'
  | 'alertsStopped';

/**
 * Whether one person gets an email: their own choice if they've made one. Otherwise the household's old
 * switch for the first two (so nothing changes for anyone until they choose), on for the alerts warning,
 * and off for the rest.
 */
export function wantsEmail(kind: EmailKind, memberEmails: unknown, household: { summaryEmail?: unknown; cycleReminder?: unknown }): boolean {
  const own = memberEmails && typeof memberEmails === 'object' ? (memberEmails as Record<string, unknown>)[kind] : undefined;
  if (typeof own === 'boolean') return own;
  if (kind === 'summary') return household.summaryEmail === true;
  if (kind === 'statementEnded') return household.cycleReminder !== false;
  return kind === 'alertsStopped';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const money = (n: number) => `$${n.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const shortDay = (day: string) => `${MONTHS[+day.slice(5, 7) - 1]} ${+day.slice(8, 10)}`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const DAY_MS = 86_400_000;

export interface Mail { subject: string; text: string; html: string }

/** One look for every notice: a title, a line under it, a few rows, and a link to the app. */
function compose(appUrl: string, title: string, lead: string, rows: [string, string][], note?: string): Mail {
  const settings = `${appUrl}#settings/household`;
  const text = [
    title,
    lead,
    '',
    ...rows.map(([a, b]) => `${a}: ${b}`),
    ...(note ? ['', note] : []),
    '',
    appUrl,
    '',
    `Change your emails in Settings › Household: ${settings}`,
  ].join('\n');
  const rowHtml = rows.map(([a, b]) =>
    `<tr><td style="padding:6px 0;color:#555">${esc(a)}</td><td style="padding:6px 0;text-align:right;font-weight:600;white-space:nowrap">${esc(b)}</td></tr>`).join('');
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f4ef;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#2b2b2b">
<div style="max-width:480px;margin:0 auto;background:#fff;border-radius:12px;padding:24px">
<h1 style="font-size:20px;margin:0 0 4px">${esc(title)}</h1>
<p style="margin:0 0 16px;color:#777;font-size:14px">${esc(lead)}</p>
${rows.length ? `<table style="width:100%;border-collapse:collapse;font-size:14px;margin:0 0 16px">${rowHtml}</table>` : ''}
${note ? `<p style="margin:0 0 20px;font-size:14px">${esc(note)}</p>` : ''}
<a href="${esc(appUrl)}" style="display:inline-block;background:#2b2b2b;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px">Open Stevies College Fund</a>
<p style="margin:24px 0 0;color:#999;font-size:12px">Change your emails in <a href="${esc(settings)}" style="color:#999">Settings › Household</a>.</p>
</div></body></html>`;
  return { subject: title, text, html };
}

/* ── Large purchase ── */

export const DEFAULT_LARGE_PURCHASE = 250;
export const largePurchaseThreshold = (v: unknown) => (typeof v === 'number' && v > 0 ? v : DEFAULT_LARGE_PURCHASE);

export function renderLargePurchase(p: { store: string; amount: number; date: string; cardholder?: string; category: string }, appUrl: string): Mail {
  const store = tidyDescription(p.store) || 'a store';
  const rows: [string, string][] = [['When', shortDay(p.date)], ['Category', p.category]];
  if (p.cardholder) rows.splice(1, 0, ['Card', p.cardholder]);
  return compose(appUrl, `${money(p.amount)} at ${store}`, 'A large purchase was just added from your card alerts.', rows,
    'Not you? Call the number on the back of your card.');
}

/* ── Budget warnings ── */

export interface Spend { category: string; amount: number; isCredit?: boolean; reimbursed?: boolean; partialPayAmount?: number | null }
export interface BudgetLine { category: string; spent: number; limit: number; level: 0 | 80 | 100 }

/** What was actually paid: nothing for a refund or a full reimbursement, the paid share of a partial one */
const paid = (t: Spend) => (t.isCredit || t.reimbursed ? 0 : t.partialPayAmount != null && t.partialPayAmount > 0 ? t.partialPayAmount : t.amount);

/** Each budget's spending this statement period. A budget can be a category or a whole group ("Food & Dining"). */
export function budgetLevels(goals: { category: string; monthlyAmount: number }[], txns: Spend[], group: (c: string) => string): BudgetLine[] {
  return goals.filter((g) => g.monthlyAmount > 0).map((g) => {
    const spent = Math.round(txns.filter((t) => t.category === g.category || group(t.category) === g.category).reduce((s, t) => s + paid(t), 0) * 100) / 100;
    const pct = (spent / g.monthlyAmount) * 100;
    return { category: g.category, spent, limit: g.monthlyAmount, level: pct >= 100 ? 100 : pct >= 80 ? 80 : 0 };
  });
}

/** Budgets that crossed 80% or 100% since the last warning this period */
export const budgetNews = (lines: BudgetLine[], warned: Record<string, number>) => lines.filter((l) => l.level > (warned[l.category] ?? 0));

export function renderBudget(lines: BudgetLine[], daysLeft: number, appUrl: string): Mail {
  const over = lines.filter((l) => l.level === 100);
  const title = lines.length === 1
    ? `${lines[0].category} is ${lines[0].level === 100 ? 'over' : 'at 80% of'} its budget`
    : over.length
      ? `${over.length} budget${over.length === 1 ? ' is' : 's are'} over this period`
      : `${lines.length} budgets are at 80%`;
  const left = daysLeft === 0 ? 'Last day of this statement period.' : `${daysLeft} day${daysLeft === 1 ? '' : 's'} left in this statement period.`;
  return compose(appUrl, title, left, lines.map((l) => [l.category, `${money(l.spent)} of ${money(l.limit)}`]));
}

/* ── Weekly check-in ── */

export function renderWeekly(w: {
  from: string;
  to: string;
  spent: number;
  purchases: number;
  top: { name: string; total: number }[];
  pace?: { spent: number; usualByNow: number; daysLeft: number } | null;
  toReview: number;
}, appUrl: string): Mail {
  const lead = `${shortDay(w.from)} – ${shortDay(w.to)} · ${w.purchases} purchase${w.purchases === 1 ? '' : 's'}`;
  const rows: [string, string][] = [['Spent this week', money(w.spent)], ...w.top.map((g): [string, string] => [g.name, money(g.total)])];
  if (w.pace) {
    rows.push(['This statement so far', money(w.pace.spent)]);
    rows.push(['A usual month by now', money(w.pace.usualByNow)]);
  }
  const notes: string[] = [];
  if (w.pace) {
    const diff = w.pace.spent - w.pace.usualByNow;
    notes.push(Math.abs(diff) < w.pace.usualByNow * 0.05 ? 'On pace with a usual month.' : diff > 0 ? `${money(diff)} ahead of a usual month.` : `${money(-diff)} under a usual month.`);
  }
  if (w.toReview > 0) notes.push(`${w.toReview} purchase${w.toReview === 1 ? '' : 's'} to review.`);
  return compose(appUrl, `Your week: ${money(w.spent)}`, lead, rows, notes.join(' ') || undefined);
}

/* ── Subscription changes ── */

export interface Change { name: string; kind: 'new' | 'up' | 'stopped'; amount: number; previous?: number }
type Line = { description: string; amount: number; transDate: string; isCredit?: boolean };

/** Same price, give or take 15% (plus 50 cents for rounding and tax) */
const samePrice = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * 0.15 + 0.5;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/**
 * What changed in the household's monthly charges with the newest statement. `periods` are one card's
 * statements, oldest first. A charge is monthly when it's from one store, about the same price, at most
 * twice a statement. New: in each of the last two statements and never before. Up: steady for 3+
 * statements, then higher (by at most half again) in the newest. Stopped: steady for 3+, then missing
 * from the last two (so it's said once).
 */
export function subscriptionChanges(periods: Line[][]): Change[] {
  const n = periods.length;
  if (n < 3) return [];
  const byStore = new Map<string, Map<number, number[]>>();
  periods.forEach((lines, i) => {
    for (const t of lines) {
      if (t.isCredit || t.amount < 2) continue;
      const name = tidyDescription(t.description);
      if (!name) continue;
      if (!byStore.has(name)) byStore.set(name, new Map());
      const m = byStore.get(name)!;
      m.set(i, [...(m.get(i) ?? []), t.amount]);
    }
  });
  const out: Change[] = [];
  for (const [name, m] of byStore) {
    if ([...m.values()].some((a) => a.length > 2)) continue;
    const seen = [...m.keys()].sort((a, b) => a - b);
    const amounts = seen.flatMap((i) => m.get(i)!);
    const steady = (xs: number[]) => xs.every((x) => samePrice(x, median(xs)));
    if (seen.length === 2 && seen[0] === n - 2 && seen[1] === n - 1 && steady(amounts)) {
      out.push({ name, kind: 'new', amount: median(amounts) });
      continue;
    }
    if (seen.length < 3) continue;
    const before = seen.filter((i) => i < n - 1).flatMap((i) => m.get(i)!);
    const latest = m.get(n - 1);
    if (latest && m.has(n - 2) && before.length >= 2 && steady(before)) {
      const was = median(before);
      const now = Math.max(...latest);
      if (now - was > 0.5 && now <= was * 1.5) out.push({ name, kind: 'up', amount: now, previous: was });
      continue;
    }
    if (seen[seen.length - 1] === n - 3 && steady(amounts)) out.push({ name, kind: 'stopped', amount: median(amounts) });
  }
  const order = { up: 0, new: 1, stopped: 2 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || b.amount - a.amount);
}

export function renderSubscriptions(changes: Change[], appUrl: string): Mail {
  const title = changes.length === 1 ? `A monthly charge changed: ${changes[0].name}` : `${changes.length} monthly charges changed`;
  const rows = changes.map((c): [string, string] => [
    c.name,
    c.kind === 'up' ? `${money(c.previous!)} → ${money(c.amount)}` : c.kind === 'new' ? `New · ${money(c.amount)}` : `Stopped · was ${money(c.amount)}`,
  ]);
  return compose(appUrl, title, 'From your newest statement.', rows);
}

/* ── Money expected back ── */

export const OWED_AFTER_DAYS = 14;

/** Purchases marked "Expecting money back" for two weeks or more, oldest first */
export function overdueReimbursements<T extends { pendingSince?: string; transDate: string }>(txns: T[], today: string): T[] {
  const cutoff = addDays(today, -OWED_AFTER_DAYS);
  return txns.filter((t) => (t.pendingSince ?? t.transDate) <= cutoff).sort((a, b) => (a.pendingSince ?? a.transDate).localeCompare(b.pendingSince ?? b.transDate));
}

export function renderReimbursements(items: { description: string; amount: number; transDate: string }[], appUrl: string): Mail {
  const total = items.reduce((s, t) => s + t.amount, 0);
  const title = items.length === 1 ? `Still waiting on ${money(total)}` : `Still waiting on ${money(total)} from ${items.length} purchases`;
  return compose(appUrl, title, 'Marked as expecting money back for two weeks or more.',
    items.slice(0, 10).map((t) => [`${tidyDescription(t.description) || 'Purchase'} · ${shortDay(t.transDate)}`, money(t.amount)]),
    'Mark them Reimbursed once the money is back.');
}

/* ── Alerts stopped arriving ── */

export const ALERTS_QUIET_DAYS = 5;

/**
 * Alerts are switched on but none has arrived for 5 days: the Gmail script may have stopped (Google
 * sometimes asks for permission again). `last` is the newest alert, or when it was connected.
 * Said once for each quiet spell.
 */
export function alertsQuiet(a: { connectedAt?: number; lastReceivedAt?: number; off?: boolean; quietWarnedFor?: number }, now: number): number | null {
  if (!a.connectedAt || a.off) return null;
  const last = a.lastReceivedAt ?? a.connectedAt;
  if (now - last < ALERTS_QUIET_DAYS * DAY_MS) return null;
  return a.quietWarnedFor === last ? null : last;
}

export function renderAlertsQuiet(last: number, today: string, appUrl: string): Mail {
  const days = Math.floor((Date.parse(`${today}T12:00:00Z`) - last) / DAY_MS);
  return compose(appUrl, 'No card alerts for a while', `Nothing has come in for ${days} days.`, [],
    'If you have been using your card, the Gmail script may have stopped. Open the BMO Alerts project in Google Apps Script, run setup once, and allow it again if asked.');
}
