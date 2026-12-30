/**
 * The household's emails besides the monthly summary: who wants each one, when each is due, and what it says.
 * Pure functions, so they can be tested without a database; mail.ts loads the data and sends.
 */
import { addDays } from './alerts';
import { tidyDescription } from './summary';
import { block, emailShell, heading, para, rowsTable } from './emailShell';
import type { YearReview } from './yearReview';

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
  // Until someone chooses, the year in review follows their monthly summary
  if (kind === 'yearReview') return wantsEmail('summary', memberEmails, household);
  return kind === 'alertsStopped';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const money = (n: number) => `$${n.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const shortDay = (day: string) => `${MONTHS[+day.slice(5, 7) - 1]} ${+day.slice(8, 10)}`;
const DAY_MS = 86_400_000;

export interface Mail { subject: string; text: string; html: string }

/** One look for every notice: a title, a line under it, a few rows, and a link to the app. */
function compose(appUrl: string, title: string, lead: string, rows: [string, string][], note?: string): Mail {
  const settings = `${appUrl}#settings/emails`;
  const text = [
    title,
    lead,
    '',
    ...rows.map(([a, b]) => `${a}: ${b}`),
    ...(note ? ['', note] : []),
    '',
    appUrl,
    '',
    `Turn it off in Settings › Emails: ${settings}`,
  ].join('\n');
  const html = emailShell({
    appUrl,
    subject: title,
    preheader: lead,
    body: block(heading(title, lead)) + (rows.length ? block(rowsTable(rows), 20) : '') + (note ? block(para(note), 20) : ''),
    footer: 'You get this because it’s on for you.',
  });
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

/* ── Month-end forecast (same rules as the app's src/lib/forecast.ts) ── */

/** Before a week in, one big purchase swings the guess too far to be useful */
export const FORECAST_AFTER_DAYS = 7;

/** Where spending ends if the rest of the period goes like the days so far; null while it's too early to say */
export function projectTotal(spent: number, daysIn: number, days: number): number | null {
  if (days <= 0 || daysIn < FORECAST_AFTER_DAYS) return null;
  return Math.round((spent / Math.min(daysIn, days)) * days * 100) / 100;
}

export interface BudgetForecast { category: string; spent: number; projected: number; limit: number }

/** Budgets this period's pace will take past their limit, furthest over first */
export function budgetForecasts(lines: BudgetLine[], daysIn: number, days: number): BudgetForecast[] {
  const out: BudgetForecast[] = [];
  for (const l of lines) {
    const projected = projectTotal(l.spent, daysIn, days);
    if (projected !== null && projected > l.limit) out.push({ category: l.category, spent: l.spent, projected, limit: l.limit });
  }
  return out.sort((a, b) => b.projected - b.limit - (a.projected - a.limit));
}

const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-CA')}`;

/** "Dining Out is heading for about $520 of $400." — at most two, then how many more */
export function forecastNote(f: BudgetForecast[]): string {
  if (f.length === 0) return '';
  const named = f.slice(0, 2).map((x) => `${x.category} is heading for about ${dollars(x.projected)} of ${dollars(x.limit)}`);
  const more = f.length > 2 ? ` ${f.length - 2} more budget${f.length - 2 === 1 ? ' is' : 's are'} heading over too.` : '';
  return `At this pace: ${named.join('; ')}.${more}`;
}

/** Budgets that crossed 80% or 100% since the last warning this period */
export const budgetNews = (lines: BudgetLine[], warned: Record<string, number>) => lines.filter((l) => l.level > (warned[l.category] ?? 0));

export function renderBudget(lines: BudgetLine[], daysLeft: number, appUrl: string, forecasts: BudgetForecast[] = []): Mail {
  const over = lines.filter((l) => l.level === 100);
  const title = lines.length === 1
    ? `${lines[0].category} is ${lines[0].level === 100 ? 'over' : 'at 80% of'} its budget`
    : over.length
      ? `${over.length} budget${over.length === 1 ? ' is' : 's are'} over this period`
      : `${lines.length} budgets are at 80%`;
  const left = daysLeft === 0 ? 'Last day of this statement period.' : `${daysLeft} day${daysLeft === 1 ? '' : 's'} left in this statement period.`;
  const ahead = forecasts.filter((f) => lines.some((l) => l.category === f.category));
  return compose(appUrl, title, left, lines.map((l) => [l.category, `${money(l.spent)} of ${money(l.limit)}`]), forecastNote(ahead) || undefined);
}

/* ── Weekly check-in ── */

export function renderWeekly(w: {
  from: string;
  to: string;
  spent: number;
  purchases: number;
  top: { name: string; total: number }[];
  pace?: { spent: number; usualByNow: number; daysLeft: number; projected?: number | null } | null;
  forecasts?: BudgetForecast[];
  toReview: number;
}, appUrl: string): Mail {
  const lead = `${shortDay(w.from)} – ${shortDay(w.to)} · ${w.purchases} purchase${w.purchases === 1 ? '' : 's'}`;
  const rows: [string, string][] = [['Spent this week', money(w.spent)], ...w.top.map((g): [string, string] => [g.name, money(g.total)])];
  if (w.pace) {
    rows.push(['This statement so far', money(w.pace.spent)]);
    rows.push(['A usual month by now', money(w.pace.usualByNow)]);
    if (w.pace.projected != null) rows.push(['At this pace, by the end', money(w.pace.projected)]);
  }
  const notes: string[] = [];
  if (w.pace) {
    const diff = w.pace.spent - w.pace.usualByNow;
    notes.push(Math.abs(diff) < w.pace.usualByNow * 0.05 ? 'On pace with a usual month.' : diff > 0 ? `${money(diff)} ahead of a usual month.` : `${money(-diff)} under a usual month.`);
  }
  if (w.forecasts?.length) notes.push(forecastNote(w.forecasts));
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

/* ── Year in review ── */

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthLong = (month: string) => MONTHS_LONG[+month.slice(5, 7) - 1];
const plural = (n: number, word: string) => `${n.toLocaleString('en-CA')} ${word}${n === 1 ? '' : 's'}`;

/** "$500.00 a month, up from $300.00", or new and stopped ones said plainly */
function changeText(c: { perMonth: number; before: number }): string {
  if (c.before <= 0) return `New, ${money(c.perMonth)} a month`;
  if (c.perMonth <= 0) return `Stopped, was ${money(c.before)} a month`;
  return `${money(c.perMonth)} a month, ${c.perMonth > c.before ? 'up' : 'down'} from ${money(c.before)}`;
}

export function renderYearReview(r: YearReview, appUrl: string): Mail {
  const title = `Your ${r.year} in review`;
  const lead = `${money(r.spent)} on the cards · ${plural(r.purchases, 'purchase')} over ${plural(r.months, 'month')}`;
  const rows: [string, string][] = [['A month on average', money(r.average)]];
  if (r.busiest && r.quietest) {
    rows.push([`Busiest: ${monthLong(r.busiest.month)}`, money(r.busiest.total)]);
    rows.push([`Quietest: ${monthLong(r.quietest.month)}`, money(r.quietest.total)]);
  }
  if (r.leftOver) rows.push([r.leftOver.total >= 0 ? 'Left over after bills and cards' : 'Short after bills and cards', money(Math.abs(r.leftOver.total))]);
  const sections: [string, [string, string][]][] = [
    ['Where it went', r.groups.map((g): [string, string] => [g.name, money(g.total)])],
    ['Top stores', r.stores.map((s): [string, string] => [`${s.name} · ${plural(s.count, 'visit')}`, money(s.total)])],
    [`Biggest changes from ${+r.year - 1}`, r.changes.map((c): [string, string] => [c.name, changeText(c)])],
  ].filter(([, list]) => list.length) as [string, [string, string][]][];

  const settings = `${appUrl}#settings/emails`;
  const text = [
    title, lead, '',
    ...rows.map(([a, b]) => `${a}: ${b}`),
    ...sections.flatMap(([name, list]) => ['', name, ...list.map(([a, b]) => `  ${a}: ${b}`)]),
    '', appUrl, '', `Turn it off in Settings › Emails: ${settings}`,
  ].join('\n');
  const html = emailShell({
    appUrl,
    subject: title,
    preheader: lead,
    body: block(heading(title, lead)) + block(rowsTable(rows), 20)
      + sections.map(([name, list]) => block(para(name, true) + rowsTable(list), 24)).join(''),
    footer: 'You get this once a year because it’s on for you.',
  });
  return { subject: title, text, html };
}
