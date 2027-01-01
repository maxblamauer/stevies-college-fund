/**
 * The monthly summary email: which month to send, what it says, and how it reads.
 * Pure functions, so they can be tested without Firebase.
 *
 * The month rules copy src/lib/spendingMonth.ts and the groups copy src/lib/categoryGroups.ts;
 * the app's tests check that they agree.
 */
import { APP_NAME, C, FONT, emailShell, esc } from './emailShell';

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

function nextMonth(month: string): string {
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
  Utilities: ['Utilities', 'Fees & Charges'],
  // Car costs sit with gas and transit: a big repair isn't a utility bill
  Transportation: ['Gas & Fuel', 'Rides & Transit', 'Transportation', 'Auto & Maintenance'],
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
  /** What was paid for card purchases: reimbursed ones left out, partly reimbursed ones at what was paid */
  spent: number;
  purchases: number;
  /** Refunds and cashback credited to the cards */
  refunds: number;
  /** Purchases (or the parts of them) that were reimbursed, left out of everything else */
  reimbursed: number;
  previous: number | null;
  /** Average of up to three months before, when there are any */
  average: number | null;
  groups: GroupLine[];
  biggest: Purchase[];
}

const NOT_SPENDING = new Set(['Payment', 'Cashback']);

/** What was really paid for a purchase: nothing if reimbursed, the paid part if partly reimbursed. */
function paidPart(t: SummaryTxn): number {
  if (t.reimbursed) return 0;
  if (t.partialPayAmount != null && t.partialPayAmount > 0) return Math.min(t.partialPayAmount, t.amount);
  return t.amount;
}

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
  let reimbursed = 0;
  const biggest: Purchase[] = [];

  for (const t of opts.txns) {
    const m = monthOf.get(t.statementId);
    if (!m) continue;
    if (t.isCredit) {
      if (m === opts.month && t.category !== 'Payment') refunds += t.amount;
      continue;
    }
    if (NOT_SPENDING.has(t.category)) continue;
    // Count only what was really paid, as the app does with "Exclude reimbursed" on
    const paid = paidPart(t);
    if (m === opts.month) reimbursed += t.amount - paid;
    if (paid <= 0) continue;
    spentIn.set(m, (spentIn.get(m) ?? 0) + paid);
    if (m !== opts.month && m !== prev) continue;
    const name = groupOf(t.category);
    const line = groups.get(name) ?? { name, total: 0, previous: 0 };
    if (m === opts.month) {
      line.total += paid;
      purchases += 1;
      biggest.push({ date: t.transDate, description: t.description, amount: paid, group: name });
    } else {
      line.previous += paid;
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
    reimbursed: round(reimbursed),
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

/** Category colours, the same as CATEGORY_COLORS in src/lib/appearance.ts (the app's tests check). */
export const CATEGORY_COLORS: Record<string, string> = {
  'Groceries': '#67a67a',
  'Restaurants & Dining': '#c88e56',
  'Shopping - Clothing': '#9e89cf',
  'Rides & Transit': '#bea651',
  'Gas & Fuel': '#64a1be',
  'Travel': '#ce7b79',
  'Shopping - Online': '#5aaea2',
  'Utilities': '#b37ec8',
  'Shopping - General': '#8394d4',
  'Subscriptions': '#6ca0c9',
  'Health': '#cb7d9c',
  'Alcohol & Liquor': '#8aac5e',
  'Fees & Charges': '#8e9ba8',
  'Payment': '#61b48b',
  'Cashback': '#6eb080',
  'Convenience Store': '#c68658',
  'Entertainment': '#a989c4',
  'Shopping - Home': '#bd8f6b',
  'Pets': '#73b498',
  'Auto & Maintenance': '#8d9db9',
  'Other': '#97a0a9',
  'Shopping': '#8394d4',
  'Transportation': '#64a1be',
  'Food & Dining': '#c88e56',
  'Lifestyle': '#a989c4',
};
const OWN_GROUP_COLORS = ['#a87a0c', '#16857c', '#b84a6f'];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (month: string) => `${MONTHS[+month.slice(5, 7) - 1]} ${month.slice(0, 4)}`;
const monthOnly = (month: string) => MONTHS[+month.slice(5, 7) - 1];
const money = (n: number) => `$${n.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const money0 = (n: number) => `$${Math.round(n).toLocaleString('en-CA')}`;
const shortDay = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${MONTHS[+iso.slice(5, 7) - 1].slice(0, 3)} ${+iso.slice(8, 10)}` : iso);

/** "AIR CANADA 0141234567 WINNIPEG MB" → "Air Canada Winnipeg MB": drop reference numbers, soften the capitals. */
export function tidyDescription(raw: string): string {
  const words = raw.replace(/[#*]\S*/g, ' ').replace(/\b\d{4,}\b/g, ' ').split(/\s+/).filter(Boolean);
  const out = words.map((w) => (w.length <= 2 && /^[A-Z]+$/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase()));
  return out.join(' ').trim() || raw.trim();
}

interface Change { text: string; up: boolean }

function change(now: number, then: number | null, against: string): Change | null {
  if (then === null || then <= 0) return null;
  const diff = now - then;
  if (Math.abs(diff) < 1) return { text: `Same as ${against}`, up: false };
  const pct = Math.round((Math.abs(diff) / then) * 100);
  return { text: `${money0(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than ${against} (${pct}%)`, up: diff > 0 };
}

export function renderSummary(s: Summary, appUrl: string): { subject: string; text: string; html: string } {
  const name = monthName(s.month);
  const subject = `${APP_NAME}: ${name} spending ${money(s.spent)}`;
  const prevName = monthOnly(prevMonth(s.month));
  const changes = [change(s.spent, s.previous, prevName), change(s.spent, s.average, 'your average')]
    .filter((c): c is Change => !!c);
  const groups = s.groups.slice(0, 6);
  const others = s.groups.slice(6);
  const top = groups[0]?.total ?? 0;
  let own = 0;
  const colorOf = (g: string) => CATEGORY_COLORS[g] ?? OWN_GROUP_COLORS[own++ % OWN_GROUP_COLORS.length];

  /* Plain text, for mail apps that don't show HTML */
  const text = [
    `${APP_NAME} — ${name}`,
    '',
    `Spent on the cards: ${money(s.spent)} across ${s.purchases} purchases`,
    ...changes.map((c) => `${c.text}`),
    s.refunds > 0 ? `Refunds and cashback: ${money(s.refunds)}` : null,
    s.reimbursed > 0 ? `Left out because it was reimbursed: ${money(s.reimbursed)}` : null,
    '',
    'Where it went',
    ...groups.map((g) => `  ${g.name}: ${money(g.total)}${g.previous > 0 ? ` (${prevName}: ${money(g.previous)})` : ''}`),
    others.length ? `  ${others.length} more: ${money(others.reduce((a, g) => a + g.total, 0))}` : null,
    '',
    s.biggest.length ? 'Biggest purchases' : null,
    ...s.biggest.map((b) => `  ${tidyDescription(b.description)}, ${shortDay(b.date)}: ${money(b.amount)}`),
    '',
    `Open ${APP_NAME}: ${appUrl}`,
  ].filter((l): l is string => l !== null).join('\n').replace(/\n{3,}/g, '\n\n');

  /* HTML: tables and inline styles, which every mail app understands */
  const td = (style: string, html: string, attrs = '') => `<td ${attrs}style="${style}">${html}</td>`;
  const section = (title: string, body: string) => `
<tr><td class="es-pad" style="padding:28px 32px 0">
  <div style="font:600 15px/1.4 ${FONT};color:${C.text};margin:0 0 12px">${esc(title)}</div>
  ${body}
</td></tr>`;

  const chip = (c: Change) => `<span style="display:inline-block;margin:0 6px 6px 0;padding:4px 10px;border-radius:999px;font:500 13px/1.4 ${FONT};background:${c.up ? '#f4e6e4' : '#e4efe7'};color:${c.up ? C.red : C.green}">${c.up ? '▲' : '▼'} ${esc(c.text)}</span>`;

  const groupRows = groups.map((g) => {
    const pct = top > 0 ? Math.max(2, Math.round((g.total / top) * 100)) : 0;
    const was = g.previous > 0 ? `<span style="font:400 12px/1.4 ${FONT};color:${C.faint};margin-right:8px">${esc(prevName)} ${esc(money0(g.previous))}</span>` : '';
    return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px">
  <tr>
    ${td(`font:500 14px/1.4 ${FONT};color:${C.text};padding:0 0 6px`, `<span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:${colorOf(g.name)};margin-right:8px;vertical-align:1px"></span>${esc(g.name)}`, 'valign="bottom" ')}
    ${td(`font:600 14px/1.4 ${FONT};color:${C.text};padding:0 0 6px;text-align:right;white-space:nowrap`, `${was}${esc(money(g.total))}`, 'valign="bottom" ')}
  </tr>
  <tr><td colspan="2" style="padding:0">
    <div style="height:6px;border-radius:3px;background:${C.track}"><div style="height:6px;width:${pct}%;border-radius:3px;background:${colorOf(g.name)}"></div></div>
  </td></tr>
</table>`;
  }).join('');
  const othersRow = others.length
    ? `<div style="font:400 13px/1.4 ${FONT};color:${C.muted}">And ${others.length} more categor${others.length === 1 ? 'y' : 'ies'}, ${esc(money(others.reduce((a, g) => a + g.total, 0)))}</div>`
    : '';

  const purchaseRows = s.biggest.map((b, i) => `
<tr>
  ${td(`padding:10px 0;${i ? `border-top:1px solid ${C.border};` : ''}font:500 14px/1.4 ${FONT};color:${C.text}`, `${esc(tidyDescription(b.description))}<div style="font:400 12px/1.4 ${FONT};color:${C.faint}">${esc(shortDay(b.date))} · ${esc(b.group)}</div>`)}
  ${td(`padding:10px 0;${i ? `border-top:1px solid ${C.border};` : ''}font:600 14px/1.4 ${FONT};color:${C.text};text-align:right;white-space:nowrap`, esc(money(b.amount)), 'valign="top" ')}
</tr>`).join('');

  const html = emailShell({
    appUrl,
    subject,
    preheader: `${money(s.spent)} on the cards in ${name}${changes[0] ? `. ${changes[0].text}` : ''}`,
    body: `
      <tr><td class="es-pad" style="padding:28px 32px 0">
        <div style="font:500 14px/1.4 ${FONT};color:${C.muted}">${esc(name)} on the cards</div>
        <div class="es-big" style="font:700 36px/1.15 ${FONT};color:${C.text};margin:6px 0 4px">${esc(money(s.spent))}</div>
        <div style="font:400 14px/1.4 ${FONT};color:${C.muted};margin:0 0 14px">${s.purchases} purchase${s.purchases === 1 ? '' : 's'}${s.refunds > 0 ? ` · <span style="color:${C.green}">${esc(money(s.refunds))} back in refunds</span>` : ''}</div>
        ${s.reimbursed > 0 ? `<div style="font:400 13px/1.4 ${FONT};color:${C.faint};margin:-8px 0 14px">Leaves out ${esc(money(s.reimbursed))} that was reimbursed</div>` : ''}
        ${changes.map(chip).join('')}
      </td></tr>
      ${groups.length ? section('Where it went', groupRows + othersRow) : ''}
      ${s.biggest.length ? section('Biggest purchases', `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${purchaseRows}</table>`) : ''}
`,
    footer: 'You get this because the monthly summary is on for you.',
  });
  return { subject, text, html };
}
