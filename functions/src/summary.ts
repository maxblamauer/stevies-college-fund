/**
 * The monthly summary email: which month to send, what it says, and how it reads.
 * Pure functions, so they can be tested without Firebase.
 *
 * The month rules copy src/lib/spendingMonth.ts and the groups copy src/lib/categoryGroups.ts;
 * the app's tests check that they agree.
 */

export type MonthBasis = 'spent' | 'paid';

export interface SummaryStatement {
  id: string;
  statementDate: string;
  periodStart?: string;
  periodEnd?: string;
  /** When it was uploaded, in ms since 1970 */
  uploadedAt?: number;
}

export interface SummaryTxn {
  statementId: string;
  transDate: string;
  amount: number;
  category: string;
  description: string;
  isCredit: boolean;
  reimbursed?: boolean;
  partialPayAmount?: number;
}

/* ── Months (same rules as src/lib/spendingMonth.ts) ── */

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;
const MAX_PERIOD_DAYS = 62;
const utc = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));

function reconcile(start: string, end: string): [string, string] {
  let s = start;
  for (let i = 0; i < 3 && ISO_DAY.test(s) && ISO_DAY.test(end) && utc(end) < utc(s); i++) {
    s = `${+s.slice(0, 4) - 1}${s.slice(4)}`;
  }
  return [s, end];
}

export function nextMonth(month: string): string {
  const y = +month.slice(0, 4);
  const m = +month.slice(5, 7);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

export function prevMonth(month: string): string {
  const y = +month.slice(0, 4);
  const m = +month.slice(5, 7);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** The month a statement counts in, 'YYYY-MM', or '' without usable dates. */
export function statementMonth(s: Pick<SummaryStatement, 'statementDate' | 'periodStart' | 'periodEnd'>, basis: MonthBasis): string {
  let month = '';
  if (s.periodStart && s.periodEnd) {
    const [ps, pe] = reconcile(s.periodStart, s.periodEnd);
    if (ISO_DAY.test(ps) && ISO_DAY.test(pe)) {
      const start = utc(ps);
      const end = utc(pe);
      if (end >= start && (end - start) / DAY_MS < MAX_PERIOD_DAYS) {
        const days = new Map<string, number>();
        for (let t = start; t <= end; t += DAY_MS) {
          const key = new Date(t).toISOString().slice(0, 7);
          days.set(key, (days.get(key) ?? 0) + 1);
        }
        for (const [key, n] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
          if (!month || n > days.get(month)!) month = key;
        }
      }
    }
  }
  if (!month && /^\d{4}-\d{2}/.test(s.statementDate)) month = s.statementDate.slice(0, 7);
  return basis === 'paid' && month ? nextMonth(month) : month;
}

/* ── Category groups (same as BUILT_IN_GROUPS in src/lib/categoryGroups.ts) ── */

export const BUILT_IN_GROUPS: Record<string, readonly string[]> = {
  Shopping: ['Shopping - Home', 'Shopping - General', 'Shopping - Clothing', 'Shopping - Online'],
  Groceries: ['Groceries', 'Alcohol & Liquor'],
  Utilities: ['Utilities', 'Fees & Charges', 'Auto & Maintenance'],
  Transportation: ['Gas & Fuel', 'Rides & Transit', 'Transportation'],
  'Food & Dining': ['Restaurants & Dining', 'Convenience Store'],
  Lifestyle: ['Entertainment', 'Subscriptions'],
};

/** category → the group it's shown under, including the household's own categories */
export function groupLookup(custom: { name: string; parent: string | null }[] = []): (category: string) => string {
  const map = new Map<string, string>();
  for (const [group, children] of Object.entries(BUILT_IN_GROUPS)) for (const c of children) map.set(c, group);
  for (const c of custom) if (c.parent) map.set(c.name, c.parent);
  return (category) => map.get(category) ?? category;
}

/* ── Which month to send ── */

/** Give people this long after the last upload to fix categories before the summary goes out. */
export const SETTLE_MS = 2 * DAY_MS;

/**
 * The newest month with statements, once its last statement has been up for SETTLE_MS,
 * if it's newer than the last one sent. Otherwise null.
 */
export function monthToSend(
  statements: SummaryStatement[],
  basis: MonthBasis,
  lastSent: string | undefined,
  now: number,
): string | null {
  let latest = '';
  let latestUpload = 0;
  for (const s of statements) {
    const m = statementMonth(s, basis);
    if (!m) continue;
    if (m > latest) { latest = m; latestUpload = s.uploadedAt ?? 0; }
    else if (m === latest) latestUpload = Math.max(latestUpload, s.uploadedAt ?? 0);
  }
  if (!latest) return null;
  if (lastSent && latest <= lastSent) return null;
  if (now - latestUpload < SETTLE_MS) return null;
  return latest;
}

/* ── What it says ── */

export interface GroupLine { name: string; total: number; previous: number }
export interface Purchase { date: string; description: string; amount: number; group: string }

export interface Summary {
  month: string;
  /** Card purchases, before refunds */
  spent: number;
  purchases: number;
  /** Refunds, cashback and reimbursements */
  refunds: number;
  previous: number | null;
  /** Average of up to three months before, when there are any */
  average: number | null;
  groups: GroupLine[];
  biggest: Purchase[];
}

const NOT_SPENDING = new Set(['Payment', 'Cashback']);

export function buildSummary(opts: {
  month: string;
  statements: SummaryStatement[];
  txns: SummaryTxn[];
  basis: MonthBasis;
  customCategories?: { name: string; parent: string | null }[];
}): Summary {
  const monthOf = new Map(opts.statements.map((s) => [s.id, statementMonth(s, opts.basis)]));
  const groupOf = groupLookup(opts.customCategories);
  const spentIn = new Map<string, number>();
  const groups = new Map<string, GroupLine>();
  const prev = prevMonth(opts.month);
  let purchases = 0;
  let refunds = 0;
  const biggest: Purchase[] = [];

  for (const t of opts.txns) {
    const m = monthOf.get(t.statementId);
    if (!m) continue;
    if (t.isCredit) {
      if (m === opts.month && t.category !== 'Payment') refunds += t.amount;
      continue;
    }
    if (NOT_SPENDING.has(t.category)) continue;
    spentIn.set(m, (spentIn.get(m) ?? 0) + t.amount);
    if (m !== opts.month && m !== prev) continue;
    const name = groupOf(t.category);
    const line = groups.get(name) ?? { name, total: 0, previous: 0 };
    if (m === opts.month) {
      line.total += t.amount;
      purchases += 1;
      if (t.reimbursed) refunds += t.amount;
      else if (t.partialPayAmount != null && t.partialPayAmount > 0) refunds += t.amount - t.partialPayAmount;
      biggest.push({ date: t.transDate, description: t.description, amount: t.amount, group: name });
    } else {
      line.previous += t.amount;
    }
    groups.set(name, line);
  }

  const before = [prev, prevMonth(prev), prevMonth(prevMonth(prev))].filter((m) => spentIn.has(m));
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    month: opts.month,
    spent: round(spentIn.get(opts.month) ?? 0),
    purchases,
    refunds: round(refunds),
    previous: spentIn.has(prev) ? round(spentIn.get(prev)!) : null,
    average: before.length ? round(before.reduce((s, m) => s + spentIn.get(m)!, 0) / before.length) : null,
    groups: [...groups.values()]
      .filter((g) => g.total > 0)
      .map((g) => ({ ...g, total: round(g.total), previous: round(g.previous) }))
      .sort((a, b) => b.total - a.total),
    biggest: biggest.sort((a, b) => b.amount - a.amount).slice(0, 3),
  };
}

/* ── How it reads ── */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (month: string) => `${MONTHS[+month.slice(5, 7) - 1]} ${month.slice(0, 4)}`;
const money = (n: number) => `$${n.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function versus(now: number, then: number | null, what: string): string | null {
  if (then === null || then <= 0) return null;
  const diff = now - then;
  if (Math.abs(diff) < 1) return `about the same as ${what}`;
  const pct = Math.round((Math.abs(diff) / then) * 100);
  return `${money(Math.abs(diff))} (${pct}%) ${diff > 0 ? 'more' : 'less'} than ${what}`;
}

export const APP_NAME = 'Stevies College Fund';

export function renderSummary(s: Summary, appUrl: string): { subject: string; text: string; html: string } {
  const name = monthName(s.month);
  const subject = `${APP_NAME}: ${name} spending ${money(s.spent)}`;
  const comparisons = [versus(s.spent, s.previous, 'the month before'), versus(s.spent, s.average, 'your recent average')]
    .filter((c): c is string => !!c);
  const groupLine = (g: GroupLine) => {
    const change = g.previous > 0 ? ` (${g.total >= g.previous ? '+' : '−'}${money(Math.abs(g.total - g.previous))})` : '';
    return { label: g.name, value: `${money(g.total)}${change}` };
  };
  const groups = s.groups.slice(0, 6).map(groupLine);
  const big = s.biggest.map((p) => ({ label: `${p.description} (${p.date.slice(5)})`, value: money(p.amount) }));

  const text = [
    `${name}: ${money(s.spent)} on the cards across ${s.purchases} purchases.`,
    ...comparisons.map((c) => `That's ${c}.`),
    s.refunds > 0 ? `Refunds and reimbursements: ${money(s.refunds)}.` : '',
    '',
    'Where it went:',
    ...groups.map((g) => `  ${g.label}: ${g.value}`),
    '',
    big.length ? 'Biggest purchases:' : '',
    ...big.map((b) => `  ${b.label}: ${b.value}`),
    '',
    `See it all: ${appUrl}`,
  ].filter((l, i, all) => l !== '' || (i > 0 && all[i - 1] !== '')).join('\n');

  const rows = (items: { label: string; value: string }[]) => items
    .map((r) => `<tr><td style="padding:4px 16px 4px 0">${esc(r.label)}</td><td style="padding:4px 0;text-align:right;white-space:nowrap">${esc(r.value)}</td></tr>`)
    .join('');
  const html = `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#222;max-width:520px">
<h2 style="font-size:20px;margin:0 0 8px">${esc(name)}</h2>
<p style="margin:0 0 4px"><strong style="font-size:24px">${esc(money(s.spent))}</strong> on the cards across ${s.purchases} purchases.</p>
${comparisons.map((c) => `<p style="margin:0;color:#555">That's ${esc(c)}.</p>`).join('')}
${s.refunds > 0 ? `<p style="margin:4px 0 0;color:#3c7a3c">Refunds and reimbursements: ${esc(money(s.refunds))}</p>` : ''}
<h3 style="font-size:16px;margin:20px 0 4px">Where it went</h3>
<table style="border-collapse:collapse">${rows(groups)}</table>
${big.length ? `<h3 style="font-size:16px;margin:20px 0 4px">Biggest purchases</h3><table style="border-collapse:collapse">${rows(big)}</table>` : ''}
<p style="margin:24px 0 0"><a href="${esc(appUrl)}">See it all in ${esc(APP_NAME)}</a></p>
<p style="margin:16px 0 0;font-size:12px;color:#888">You get this because the monthly summary email is on in Settings. Anyone in the household can turn it off there.</p>
</div>`;
  return { subject, text, html };
}
