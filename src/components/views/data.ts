/**
 * What the theme dashboards (Trends, Cash flow, Calendar) receive from Dashboard.
 * Dashboard owns loading and filters; each view only arranges and charts this data.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { CHILD_TO_PARENT } from '../../lib/categoryGroups';
import type { FixedExpense, IncomeSource, TxnFocus } from '../../types';
import { incomeInMonth as payrollIncomeInMonth } from '../../../functions/src/payroll';

export interface ViewTxn {
  statementId: string;
  transDate: string;
  amount: number;
  category: string;
  cardholder: string;
  description?: string;
  /** A refund or reimbursement, as a negative amount. Totals include it; purchase counts do not. */
  refund?: boolean;
}

/** One month of spending: every statement whose (offset) month matches. */
export interface Period {
  key: string; // YYYY-MM
  label: string; // "Nov '26"
  longLabel: string; // "November 2026"
  statementIds: string[];
  start: string; // earliest period start, YYYY-MM-DD
  end: string; // latest period end
  /** Net of refunds. */
  total: number;
  /** Refunds and reimbursements already taken off the total. */
  refunds: number;
}

export interface ViewData {
  /** Card charges in the current card and cardholder scope, every statement of the selected year. */
  txns: ViewTxn[];
  periods: Period[];
  /** '' when all statements are shown. */
  selectedStatement: string;
  /** Index into periods of the selected statement, else the latest period. */
  focusIndex: number;
  fixedExpenses: FixedExpense[];
  incomeSources: IncomeSource[];
  /** Monthly budget per category or category group. Empty when none are set. */
  budgetGoals: Map<string, number>;
  mode: 'dark' | 'light';
  fmt: (n: number) => string;
  onCategoryClick: (category: string) => void;
  /** Open Transactions filtered to a thing: the one click rule for every chart */
  onOpen: (focus: TxnFocus) => void;
  /** The whole range when all statements are shown, like "2026" or "Jan '26 to Dec '26". */
  yearLabel: string;
  /** Focus a month (null for the default), which also sets the statement filter. */
  onPick: (index: number | null) => void;
  /** Open Settings › Income, where each person’s income and pay history are set */
  onEditPlan?: () => void;
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Parent group for a category (Shopping - Online → Shopping). */
export function groupOf(category: string): string {
  return CHILD_TO_PARENT[category] ?? category;
}

/** Whole dollars, compact past 10K: $842, $4,210, $12.4K. */
export function money0(n: number): string {
  const a = Math.abs(n);
  const s = a >= 10000 ? `$${(a / 1000).toFixed(1)}K` : `$${Math.round(a).toLocaleString('en-CA')}`;
  return n < 0 ? `−${s}` : s;
}

export function parseDay(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function shortDate(iso: string): string {
  const d = parseDay(iso);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

export function longDate(iso: string): string {
  const d = parseDay(iso);
  return `${WEEKDAYS[d.getDay()]}, ${MONTHS_LONG[d.getMonth()]} ${d.getDate()}`;
}

/** Sum of values by key. */
function sumBy<T>(items: T[], key: (t: T) => string, value: (t: T) => number): Map<string, number> {
  const m = new Map<string, number>();
  for (const it of items) {
    const k = key(it);
    m.set(k, (m.get(k) ?? 0) + value(it));
  }
  return m;
}

/** Spending per category group in one period, largest first. */
export function groupTotals(txns: ViewTxn[], statementIds: Set<string> | null): { name: string; total: number }[] {
  const scoped = statementIds ? txns.filter((t) => statementIds.has(t.statementId)) : txns;
  return [...sumBy(scoped, (t) => groupOf(t.category), (t) => t.amount)]
    .map(([name, total]) => ({ name, total }))
    .filter((g) => g.total > 0.005)
    .sort((a, b) => b.total - a.total);
}

/** Round up to a clean axis maximum with `ticks` steps. */
export function niceMax(v: number, ticks = 4): number {
  if (v <= 0) return ticks;
  const raw = v / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => s >= raw) ?? 10 * mag;
  return step * ticks;
}

/** Width of an element, kept up to date. 0 until it has been measured. */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * A person's take-home income in a month ('YYYY-MM'): from their first paystub on, that month's
 * paycheques; before that (or with no paystubs) the earlier amount that covers it, otherwise today's.
 */
export function incomeInMonth(source: IncomeSource, key: string): number {
  return payrollIncomeInMonth(source, key);
}

/** What a fixed expense cost in a month ('YYYY-MM'): the earlier amount that covers it, otherwise today's. */
export function fixedAmountInMonth(expense: FixedExpense, key: string): number {
  const covering = (expense.earlier ?? []).filter((e) => e.until >= key).sort((a, b) => a.until.localeCompare(b.until));
  return covering.length ? covering[0].amount : expense.amount;
}

/** Fixed expenses that apply in a YYYY-MM month, each with the amount it cost that month. */
export function fixedForMonth(expenses: FixedExpense[], key: string): FixedExpense[] {
  const start = `${key}-01`;
  const end = `${key}-31`;
  return expenses
    .filter((e) => e.startDate <= end && (!e.endDate || e.endDate >= start))
    .map((e) => (e.earlier?.length ? { ...e, amount: fixedAmountInMonth(e, key) } : e))
    .filter((e) => e.amount !== 0); // a month at $0 has nothing to show
}

/* ── Day shading: five steps of the chart color ── */

const DAY_MIX = [0, 18, 36, 56, 76];

/** Quartile cut points of the days with spending, so a few huge days don't flatten the rest. */
export function dayThresholds(values: number[]): number[] {
  const s = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (!s.length) return [1, 1, 1];
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return [q(0.25), q(0.5), q(0.75)];
}

export function dayLevel(v: number, cuts: number[]): number {
  if (v <= 0) return 0;
  return v <= cuts[0] ? 1 : v <= cuts[1] ? 2 : v <= cuts[2] ? 3 : 4;
}

export function dayFill(level: number): string | undefined {
  return level ? `color-mix(in oklab, var(--chart-accent) ${DAY_MIX[level]}%, var(--bg-card))` : undefined;
}

/* ── Merchants ── */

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
function merchantWords(raw: string): string[] | string {
  const s0 = raw.toUpperCase().trim();
  for (const [re, name] of BRANDS) if (re.test(s0)) return name;
  const s = s0
    // A foreign purchase as BMO prints it: "MXN 250@0.0771234 STORE"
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

export type MerchantNamer = (raw: string | undefined, fallback: string) => string;

/** A merchant for Transactions: its name plus every raw statement line the namer folds into it. */
export function merchantFocus(txns: ViewTxn[], nameOf: MerchantNamer, name: string, fallback = ''): NonNullable<TxnFocus['merchant']> {
  const descriptions = new Set<string>();
  for (const t of txns) if (t.description && nameOf(t.description, fallback || t.category) === name) descriptions.add(t.description);
  return { name, descriptions: [...descriptions] };
}

/**
 * Names merchants from raw statement lines: "COSTCO WHOLESALE #1234 OTTAWA ON" → "Costco",
 * "SQ *BLUE DOOR CAFE" → "Blue Door Cafe". It learns city names from the lines themselves:
 * a last word that follows two or more different merchants is a place, and is dropped.
 */
export function merchantNamer(txns: ViewTxn[]): MerchantNamer {
  const before = new Map<string, Set<string>>();
  for (const t of txns) {
    if (!t.description) continue;
    const w = merchantWords(t.description);
    if (typeof w === 'string' || w.length < 2) continue;
    const last = w[w.length - 1];
    if (!before.has(last)) before.set(last, new Set());
    before.get(last)!.add(w[0]);
  }
  const places = new Set([...before].filter(([, firsts]) => firsts.size >= 2).map(([w]) => w));
  const cache = new Map<string, string>();
  return (raw, fallback) => {
    if (!raw || !raw.trim()) return fallback;
    const hit = cache.get(raw);
    if (hit) return hit;
    const w = merchantWords(raw);
    let name: string;
    if (typeof w === 'string') name = w;
    else {
      let words = w;
      // Keep the place when it is part of the name: "Air Canada" is not "Air"
      while (words.length > 1 && places.has(words[words.length - 1]) && !(words.length === 2 && words[0].length <= 3)) words = words.slice(0, -1);
      if (words.length > 3) words = words.slice(0, 3);
      name = words.length ? titleCase(words) : fallback;
    }
    cache.set(raw, name);
    return name;
  };
}

export interface MerchantTotal {
  name: string;
  total: number;
  count: number;
  category: string;
  /** Refunds and reimbursements already taken off the total. */
  refunded: number;
}

/** Spending per merchant, largest first. */
export function merchantTotals(txns: ViewTxn[], nameOf: MerchantNamer = merchantNamer(txns)): MerchantTotal[] {
  const m = new Map<string, MerchantTotal & { cats: Map<string, number> }>();
  for (const t of txns) {
    const name = nameOf(t.description, t.category);
    const e = m.get(name) ?? { name, total: 0, count: 0, refunded: 0, category: t.category, cats: new Map() };
    e.total += t.amount;
    if (t.refund) e.refunded -= t.amount;
    else e.count += 1;
    e.cats.set(t.category, (e.cats.get(t.category) ?? 0) + t.amount);
    m.set(name, e);
  }
  return [...m.values()]
    .filter((e) => e.count > 0 && (e.total > 0.005 || e.refunded > 0.005))
    .map(({ cats, ...e }) => ({ ...e, category: [...cats].sort((a, b) => b[1] - a[1])[0][0] }))
    .sort((a, b) => b.total - a.total);
}

/** Purchases only, leaving out any refunded in full (a refund for the same amount from the same place). */
export function keptPurchases(txns: ViewTxn[]): ViewTxn[] {
  const refunds = new Map<string, number>();
  const key = (t: ViewTxn) => `${t.description ?? t.category}|${Math.abs(t.amount).toFixed(2)}`;
  for (const t of txns) if (t.refund) refunds.set(key(t), (refunds.get(key(t)) ?? 0) + 1);
  return txns.filter((t) => {
    if (t.refund) return false;
    const n = refunds.get(key(t)) ?? 0;
    if (n === 0) return true;
    refunds.set(key(t), n - 1);
    return false;
  });
}

/* ── Recurring charges ── */

export interface Recurring {
  name: string;
  category: string;
  /** Typical charge, the median of what was seen. */
  amount: number;
  /** The most recent charge, and what it was before its last price change. */
  last: number;
  previous: number;
  changedOn: string | null;
  lastDate: string;
  months: number;
  /** Charged in the focus month. */
  inFocus: boolean;
  /** 'stopped': not charged in either of the last two months, so probably cancelled. */
  status: 'new' | 'up' | 'down' | 'steady' | 'stopped';
}

/** Two charges are the same price, give or take 15% (plus 50 cents for rounding and tax). */
const samePrice = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * 0.15 + 0.5;
/** A recurring charge may change price once, by at most half again (a subscription going up). */
const MAX_PRICE_CHANGES = 1;
const MAX_PRICE_RATIO = 1.5;

/**
 * Charges from one merchant at about the same amount, about once a month:
 * seen in at least 3 months (or each of the last 2, flagged new), at most twice in any month,
 * and steady in price apart from one price change of up to 50% (a subscription going up is still one).
 * Ones not seen in either of the last two months are flagged stopped and listed last.
 */
export function findRecurring(txns: ViewTxn[], periods: Period[], focusIndex: number): Recurring[] {
  const periodOf = new Map<string, number>();
  periods.forEach((p, i) => p.statementIds.forEach((id) => periodOf.set(id, i)));
  const nameOf = merchantNamer(txns);
  const byMerchant = new Map<string, { t: ViewTxn; p: number }[]>();
  for (const t of txns) {
    if (t.refund) continue;
    const p = periodOf.get(t.statementId);
    if (p === undefined) continue;
    const name = nameOf(t.description, '');
    if (!name) continue;
    if (!byMerchant.has(name)) byMerchant.set(name, []);
    byMerchant.get(name)!.push({ t, p });
  }
  const lastTwo = new Set([periods.length - 1, periods.length - 2]);
  const out: Recurring[] = [];
  for (const [name, list] of byMerchant) {
    const perMonth = new Map<number, number>();
    for (const { p } of list) perMonth.set(p, (perMonth.get(p) ?? 0) + 1);
    if ([...perMonth.values()].some((n) => n > 2)) continue;
    // Three months or more, or a new one seen in each of the last two months
    const isNew = perMonth.size === 2 && [...perMonth.keys()].every((p) => lastTwo.has(p)) && periods.length > 2;
    if (perMonth.size < 3 && !isNew) continue;
    const sorted = [...list].sort((a, b) => a.t.transDate.localeCompare(b.t.transDate));
    // Split into runs at the same price; each new run is a price change
    let runStart = 0;
    let changes = 0;
    let tooBig = false;
    for (let i = 1; i < sorted.length; i++) {
      const a = sorted[i - 1].t.amount;
      const b = sorted[i].t.amount;
      if (samePrice(a, b)) continue;
      changes += 1;
      runStart = i;
      if (Math.max(a, b) > MAX_PRICE_RATIO * Math.min(a, b)) tooBig = true;
    }
    if (changes > MAX_PRICE_CHANGES || tooBig) continue;
    // The typical charge: the middle one at the current price
    const current = sorted.slice(runStart).map((x) => x.t.amount).sort((a, b) => a - b);
    const med = current[Math.floor(current.length / 2)];
    if (med < 2) continue;
    const last = sorted[sorted.length - 1];
    const lastPeriod = Math.max(...perMonth.keys());
    const stopped = periods.length >= 3 && lastPeriod < periods.length - 2;
    // The last time the price changed, and what it was before
    let k = sorted.length - 1;
    while (k > 0 && Math.abs(sorted[k - 1].t.amount - last.t.amount) <= 0.5) k -= 1;
    const before = k > 0 ? sorted[k - 1].t.amount : last.t.amount;
    out.push({
      name,
      category: last.t.category,
      amount: med,
      last: last.t.amount,
      previous: before,
      changedOn: k > 0 ? sorted[k].t.transDate : null,
      lastDate: last.t.transDate,
      months: perMonth.size,
      inFocus: perMonth.has(focusIndex),
      status: stopped ? 'stopped' : isNew ? 'new' : last.t.amount - before > 0.5 ? 'up' : before - last.t.amount > 0.5 ? 'down' : 'steady',
    });
  }
  return out.sort((a, b) => Number(a.status === 'stopped') - Number(b.status === 'stopped') || b.amount - a.amount);
}

/* ── Running total through a statement ── */

/** Day-by-day running total from a period's first day. Index 0 is day 1. */
export function runningTotal(txns: ViewTxn[], period: Period): number[] {
  const start = parseDay(period.start);
  const end = parseDay(period.end);
  const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000) + 1);
  const daily = new Array(days).fill(0);
  const ids = new Set(period.statementIds);
  for (const t of txns) {
    if (!ids.has(t.statementId)) continue;
    const i = Math.round((parseDay(t.transDate).getTime() - start.getTime()) / 86400000);
    daily[Math.min(Math.max(i, 0), days - 1)] += t.amount;
  }
  let acc = 0;
  return daily.map((v) => (acc += v));
}

/* ── Purchase sizes ── */

const SIZE_BUCKETS: { label: string; max: number }[] = [
  { label: 'Under $20', max: 20 },
  { label: '$20 to $50', max: 50 },
  { label: '$50 to $100', max: 100 },
  { label: '$100 to $250', max: 250 },
  { label: '$250 and up', max: Infinity },
];

export function sizeBuckets(txns: ViewTxn[]): { label: string; count: number; total: number }[] {
  const out = SIZE_BUCKETS.map((b) => ({ label: b.label, count: 0, total: 0 }));
  for (const t of txns) {
    if (t.refund) continue;
    const i = SIZE_BUCKETS.findIndex((b) => t.amount < b.max);
    out[i].count += 1;
    out[i].total += t.amount;
  }
  return out;
}

/** " money" when the text shows a dollar amount, so Hide amounts blurs it; "" for words like a month or a store */
export function moneyClass(text: unknown): string {
  return typeof text === 'string' && text.includes('$') ? ' money' : '';
}
