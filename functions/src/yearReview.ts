/**
 * Year in review: a year's totals, top stores, biggest changes and what was left over.
 * No imports on purpose: the app imports this file too (src/components/YearReview.tsx), so the
 * December email and the dashboard recap always show the same numbers.
 */

/* ── Store names (the same rules as the app's Trends view, src/components/views/data.ts) ── */

const BRANDS: [RegExp, string][] = [
  [/\bAMZN\b|AMAZON/, 'Amazon'],
  [/\bUBER\s*\*?\s*EATS|UBEREATS/, 'Uber Eats'],
  [/\bUBER\b/, 'Uber'],
  [/APPLE\.COM|\bAPPLE\b/, 'Apple'],
  [/GOOGLE\s*\*/, 'Google'],
  [/NETFLIX/, 'Netflix'],
  [/SPOTIFY/, 'Spotify'],
  [/COSTCO/, 'Costco'],
  [/TIM\s*HORTON/, 'Tim Hortons'],
  [/STARBUCKS/, 'Starbucks'],
  [/MCDONALD/, "McDonald's"],
  [/WAL-?MART/, 'Walmart'],
  [/SHOPPERS\s*DRUG/, 'Shoppers Drug Mart'],
  [/CANADIAN\s*TIRE/, 'Canadian Tire'],
];

const PROVINCES = /\s+(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT|CA|USA?|[A-Z]{2})$/;

/** Statement line → upper-case words, with store numbers, codes and the province removed. */
function storeWords(raw: string): string[] | string {
  const s0 = raw.toUpperCase().trim();
  for (const [re, name] of BRANDS) if (re.test(s0)) return name;
  const s = s0
    .replace(/^[A-Z]{3}\s+[\d.,]+\s*@\s*[\d.]*\s*/, '')
    .replace(/^(SQ|TST|SP|PP|PAYPAL|IC|DD|WWW)\s*\*\s*/, '')
    .replace(/\*.*$/, '')
    .replace(/#\s*\d+.*$/, '')
    .replace(/\b(WWW\.|\.COM|\.CA)\b/g, ' ')
    .replace(/\S*\d\S*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(PROVINCES, '')
    .trim();
  return s.split(' ').filter((w) => w.length > 1);
}

const titleCase = (words: string[]) => words.map((w) => (w.length <= 3 && !/[AEIOU]/.test(w) ? w : w[0] + w.slice(1).toLowerCase())).join(' ');

/** Names stores from statement lines, dropping a trailing city once it follows two or more different stores. */
export function storeNamer(descriptions: string[]): (raw: string, fallback: string) => string {
  const before = new Map<string, Set<string>>();
  for (const d of descriptions) {
    const w = storeWords(d);
    if (typeof w === 'string' || w.length < 2) continue;
    const last = w[w.length - 1];
    if (!before.has(last)) before.set(last, new Set());
    before.get(last)!.add(w[0]);
  }
  const places = new Set([...before].filter(([, firsts]) => firsts.size >= 2).map(([w]) => w));
  return (raw, fallback) => {
    if (!raw.trim()) return fallback;
    const w = storeWords(raw);
    if (typeof w === 'string') return w;
    let words = w;
    while (words.length > 1 && places.has(words[words.length - 1]) && !(words.length === 2 && words[0].length <= 3)) words = words.slice(0, -1);
    if (words.length > 3) words = words.slice(0, 3);
    return words.length ? titleCase(words) : fallback;
  };
}

/* ── The review ── */

export interface ReviewLine {
  /** The spending month, 'YYYY-MM' */
  month: string;
  /** Category group, like "Food & Dining" */
  group: string;
  description: string;
  /** What was paid; a refund is negative */
  amount: number;
}

export interface MonthTotal { month: string; total: number }
export interface StoreTotal { name: string; total: number; count: number }
/** A group's spending a month this year against last year */
export interface GroupChange { name: string; perMonth: number; before: number }

export interface YearReview {
  year: string;
  /** Net of refunds */
  spent: number;
  purchases: number;
  /** Months with spending this year */
  months: number;
  average: number;
  busiest: MonthTotal | null;
  quietest: MonthTotal | null;
  groups: { name: string; total: number }[];
  stores: StoreTotal[];
  changes: GroupChange[];
  /** Income less fixed bills and card spending, over the same months. Null without income. */
  leftOver: { total: number; income: number } | null;
}

/** A year needs this many months before the review says much */
export const REVIEW_MIN_MONTHS = 3;

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * `lines` can cover any years: only `year` counts, and the year before is used for changes.
 * `incomeIn` and `fixedIn` give a month's income and fixed bills, when the household has set them.
 */
export function buildYearReview(o: {
  year: string;
  lines: ReviewLine[];
  incomeIn?: (month: string) => number;
  fixedIn?: (month: string) => number;
}): YearReview {
  const prevYear = String(+o.year - 1);
  const mine = o.lines.filter((l) => l.month.startsWith(`${o.year}-`));
  const earlier = o.lines.filter((l) => l.month.startsWith(`${prevYear}-`));
  const nameOf = storeNamer(mine.map((l) => l.description));

  const byMonth = new Map<string, number>();
  const byGroup = new Map<string, number>();
  const stores = new Map<string, StoreTotal>();
  let purchases = 0;
  for (const l of mine) {
    byMonth.set(l.month, (byMonth.get(l.month) ?? 0) + l.amount);
    byGroup.set(l.group, (byGroup.get(l.group) ?? 0) + l.amount);
    const name = nameOf(l.description, l.group);
    const s = stores.get(name) ?? { name, total: 0, count: 0 };
    s.total += l.amount;
    if (l.amount > 0) { s.count += 1; purchases += 1; }
    stores.set(name, s);
  }

  const months = [...byMonth].map(([month, total]) => ({ month, total: round(total) })).sort((a, b) => a.month.localeCompare(b.month));
  const spent = round(months.reduce((s, m) => s + m.total, 0));
  const ranked = [...months].sort((a, b) => b.total - a.total);
  const enough = months.length >= REVIEW_MIN_MONTHS;

  // Changes by the month, so a year with fewer statements compares fairly
  const prevMonths = new Set(earlier.map((l) => l.month)).size;
  const changes: GroupChange[] = [];
  if (enough && prevMonths >= REVIEW_MIN_MONTHS) {
    const prevGroup = new Map<string, number>();
    for (const l of earlier) prevGroup.set(l.group, (prevGroup.get(l.group) ?? 0) + l.amount);
    for (const name of new Set([...byGroup.keys(), ...prevGroup.keys()])) {
      const perMonth = round((byGroup.get(name) ?? 0) / months.length);
      const before = round((prevGroup.get(name) ?? 0) / prevMonths);
      const diff = Math.abs(perMonth - before);
      // Small moves are noise: at least $25 a month and a tenth of the old amount
      if (diff >= 25 && diff >= before * 0.1) changes.push({ name, perMonth, before });
    }
    changes.sort((a, b) => Math.abs(b.perMonth - b.before) - Math.abs(a.perMonth - a.before));
  }

  let leftOver: YearReview['leftOver'] = null;
  if (o.incomeIn) {
    const income = round(months.reduce((s, m) => s + o.incomeIn!(m.month), 0));
    const fixed = o.fixedIn ? months.reduce((s, m) => s + o.fixedIn!(m.month), 0) : 0;
    if (income > 0) leftOver = { total: round(income - fixed - spent), income };
  }

  return {
    year: o.year,
    spent,
    purchases,
    months: months.length,
    average: months.length ? round(spent / months.length) : 0,
    busiest: enough ? ranked[0] : null,
    quietest: enough ? ranked[ranked.length - 1] : null,
    groups: [...byGroup].map(([name, total]) => ({ name, total: round(total) })).filter((g) => g.total > 0).sort((a, b) => b.total - a.total).slice(0, 5),
    stores: [...stores.values()].filter((s) => s.count > 0 && s.total > 0.005).map((s) => ({ ...s, total: round(s.total) })).sort((a, b) => b.total - a.total).slice(0, 5),
    changes: changes.slice(0, 3),
    leftOver,
  };
}

/* ── Inputs, shared by the email and the app so both count the same way ── */

export interface ReviewSource {
  amount: number;
  category: string;
  isCredit?: boolean;
  reimbursed?: boolean;
  partialPayAmount?: number | null;
}

/** What a transaction adds to the year: purchases at what was paid, refunds taken off, card payments and cashback left out. */
export function reviewAmount(t: ReviewSource): number {
  if (t.category === 'Payment') return 0;
  if (t.isCredit) return -t.amount;
  if (t.category === 'Cashback' || t.reimbursed) return 0;
  return t.partialPayAmount != null && t.partialPayAmount > 0 ? Math.min(t.partialPayAmount, t.amount) : t.amount;
}

/** An amount that changed over time ('earlier' entries cover up to and including a month), in a 'YYYY-MM' month */
export function amountInMonth(item: { amount: number; earlier?: { until: string; amount: number }[] }, month: string): number {
  const covering = (item.earlier ?? []).filter((e) => e.until >= month).sort((a, b) => a.until.localeCompare(b.until));
  return covering.length ? covering[0].amount : item.amount;
}

/** Fixed bills in a 'YYYY-MM' month: those running that month, at what they cost then */
export function fixedInMonth(expenses: { amount: number; startDate: string; endDate?: string; earlier?: { until: string; amount: number }[] }[], month: string): number {
  return expenses
    .filter((e) => e.startDate <= `${month}-31` && (!e.endDate || e.endDate >= `${month}-01`))
    .reduce((s, e) => s + amountInMonth(e, month), 0);
}

/**
 * The year a review is due for, given the newest settled spending month: December's year once December
 * is in (or January's or February's, when December had no statement), unless it was already sent.
 */
export function yearToReview(latest: string | null, lastSent: string | undefined): string | null {
  if (!latest) return null;
  const y = +latest.slice(0, 4);
  const m = +latest.slice(5, 7);
  const year = m === 12 ? y : m <= 2 ? y - 1 : null;
  if (year === null || (lastSent && lastSent >= String(year))) return null;
  return String(year);
}
