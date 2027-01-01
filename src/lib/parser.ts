import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import { categorizeTransaction } from './categorize';
import type { CategoryMapping } from './categorize';
import { reconcileBillingPeriod } from './statementPeriod';
import type { CardProfile } from '../types';
import { isPaymentLine } from './payments';

GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.mjs',
  import.meta.url
).toString();

export interface ParsedTransaction {
  transDate: string;
  postingDate: string;
  description: string;
  amount: number;
  isCredit: boolean;
  cardholder: string;
  category: string;
  confirmed: boolean;
}

export interface ParsedStatement {
  statementDate: string;
  periodStart: string;
  periodEnd: string;
  totalBalance: number;
  transactions: ParsedTransaction[];
  /** The statement's own totals, to check nothing was missed (see checkTotals) */
  totals?: StatementTotals;
  /** Last four digits of each cardholder's card, as printed on the statement: ending → cardholder */
  cardEndings?: Record<string, string>;
  /** A joint card whose statement should split purchases by person, but no person's section was found:
   * every line went to the first cardholder, so the reading can't be trusted as it is */
  unsplit?: boolean;
}

export interface StatementTotals {
  /** "Purchases and other charges" */
  purchases?: number;
  /** "Payments and credits" */
  credits?: number;
}

// ============================================================
// Shared utilities
// ============================================================

const MONTHS: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
  january: '01', february: '02', march: '03', april: '04',
  june: '06', july: '07', august: '08', september: '09',
  october: '10', november: '11', december: '12',
};

export async function extractText(data: Uint8Array): Promise<string> {
  const doc = await getDocument({ data }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '));
  }
  return pages.join('\n');
}

/** Try to normalize any date string to YYYY-MM-DD. A year written in the date wins over fallbackYear. */
function normalizeDate(dateStr: string, fallbackYear: number): string {
  // "Jan 15, 2026" (checked first, so its year isn't dropped by the "Jan 15" rule below)
  let m = dateStr.match(/([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (m) {
    const month = MONTHS[m[1].toLowerCase()];
    if (month) return `${parseInt(m[3])}-${month}-${m[2].padStart(2, '0')}`;
  }

  // "15 Jan" or "15 Jan 2026"
  m = dateStr.match(/(\d{1,2})\s+([A-Za-z]+)\.?,?\s*(\d{4})?/);
  if (m) {
    const month = MONTHS[m[2].toLowerCase()];
    if (month) {
      const yr = m[3] ? parseInt(m[3]) : fallbackYear;
      return `${yr}-${month}-${m[1].padStart(2, '0')}`;
    }
  }

  // "Jan 15" or "Jan. 15"
  m = dateStr.match(/([A-Za-z]+)\.?\s+(\d{1,2})/);
  if (m) {
    const month = MONTHS[m[1].toLowerCase()];
    if (month) return `${fallbackYear}-${month}-${m[2].padStart(2, '0')}`;
  }

  // "2026-01-15"
  m = dateStr.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;

  // "01/15/2026" or "01/15"
  m = dateStr.match(/(\d{2})\/(\d{2})(?:\/(\d{4}))?/);
  if (m) {
    const yr = m[3] ? parseInt(m[3]) : fallbackYear;
    return `${yr}-${m[1]}-${m[2]}`;
  }

  return dateStr;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function shiftYear(iso: string, by: number): string {
  return `${parseInt(iso.slice(0, 4), 10) + by}${iso.slice(4)}`;
}

/**
 * Statement lines show "Dec 5", not the year, so every purchase gets one year (usually the closing year).
 * On a statement that runs from December into January that puts December purchases a year late, or
 * January ones a year early. Put each date back inside the billing period, give or take a month.
 * This is the real date of the purchase. Which month the statement counts as is worked out later from
 * its billing period (see spendingMonth), so it isn't involved here.
 */
function fitDatesToPeriod(
  transactions: ParsedTransaction[],
  periodStart: string,
  periodEnd: string,
): void {
  const end = ISO_DAY.test(periodEnd) ? addDays(periodEnd, 31) : '';
  const start = ISO_DAY.test(periodStart) ? addDays(periodStart, -31) : '';
  if (!end) return;
  const fit = (iso: string) => {
    if (!ISO_DAY.test(iso)) return iso;
    if (iso > end) return shiftYear(iso, -1);
    if (start && iso < start && shiftYear(iso, 1) <= end) return shiftYear(iso, 1);
    return iso;
  };
  for (const t of transactions) {
    t.transDate = fit(t.transDate);
    t.postingDate = fit(t.postingDate);
  }
}

/** Extract a 4-digit year from text, preferring context near "statement" or "period" */
function detectYear(text: string): number {
  const contextMatch = text.match(/(?:statement|period|closing|date)[^]*?(\d{4})/i);
  if (contextMatch) {
    const yr = parseInt(contextMatch[1]);
    if (yr >= 2020 && yr <= 2040) return yr;
  }
  const anyYear = text.match(/\b(20[2-4]\d)\b/);
  if (anyYear) return parseInt(anyYear[1]);
  return new Date().getFullYear();
}

// ============================================================
// Finding transaction lines (shared by every parser)
// ============================================================

const DATE_PATTERNS = [
  // "Jan 15" or "Jan. 15"
  '([A-Z][a-z]+\\.?\\s+\\d{1,2})',
  // "01/15" or "01-15"
  '(\\d{2}[/\\-]\\d{2})',
  // "2026-01-15"
  '(\\d{4}-\\d{2}-\\d{2})',
];

/** Currencies a foreign purchase can be shown in, next to the Canadian amount */
const FX = '(?:USD|EUR|GBP|JPY|AUD|NZD|MXN|CHF|CNY|HKD|INR|KRW|SGD|THB|SEK|NOK|DKK|PLN|CZK|HUF|ISK|ZAR|BRL|AED|TRY|PHP|IDR|VND|TWD|ILS|COP|PEN|CLP|ARS|CRC|DOP|JMD|XCD|BSD)';

/**
 * The amount ending a line: "45.67", "$1,020.00", "500.00 CR", "-12.00". Not a foreign amount ("23.45 USD @ 1.3812",
 * or BMO's "USD 23.45@1.3812"), and not the start of a longer number (an exchange rate like 0.077123).
 */
const AMOUNT = `(-\\s?)?\\$?([\\d,]+\\.\\d{2})(?!\\d)(?!\\s*${FX}\\b)(?!\\s*@)\\s*(CR|cr|-)?`;

/** A foreign amount and rate left in the description: "23.45 USD @ 1.381236", or BMO's "MXN 250@0.0771234" in front */
const FX_DETAIL = new RegExp(`\\s*[\\d,]+\\.\\d{2}\\s*${FX}\\b\\s*@?\\s*(?:[A-Za-z ]{0,20}\\s)?[\\d.]*`, 'g');
const FX_PREFIX = new RegExp(`^${FX}\\s+[\\d,.]+\\s*@\\s*[\\d.]*\\s*`);

/** Column headings and statement totals that look like a transaction line. Whole phrases, so a store
 * whose name starts with one of these words ("NEW YORK FRIES", "POSTMATES") is still kept. */
const NOT_A_TRANSACTION = [
  /^TRANS(?:ACTION)?\.?\s+DATE\b/i,
  /^POST(?:ING)?\.?\s+DATE\b/i,
  /^DESCRIPTION\b/i,
  /^AMOUNT\b/i,
  /^(?:SUB)?TOTAL\s+(?:FOR|OF|BALANCE|AMOUNT|PURCHASES|CREDITS|PAYMENTS|NEW|INTEREST|FEES)\b/i,
  /^(?:OPENING|CLOSING|PREVIOUS|NEW)\s+BALANCE\b/i,
  /^BALANCE\s+(?:FORWARD|FROM|DUE)\b/i,
  /^MINIMUM\s+(?:PAYMENT|AMOUNT)\b/i,
  /^PAYMENT\s+DUE\b/i,
  /^CREDIT\s+LIMIT\b/i,
  /^PAGE\s+\d/i,
  /^\d+\s+of\s+\d+$/i,
];

/**
 * Every "date [date] description amount" line in a piece of statement text, in the order they appear.
 * Two identical purchases on the same day are two lines here: lines are told apart by where they sit
 * in the text, not by what they say.
 */
function scanTransactions(
  text: string,
  year: number,
  mappings: CategoryMapping[],
  cardholder: string,
  twoDates: boolean,
): ParsedTransaction[] {
  const found: { at: number; txn: ParsedTransaction }[] = [];
  const taken: [number, number][] = [];
  const free = (start: number, end: number) => !taken.some(([a, b]) => start < b && a < end);

  const collect = (re: RegExp, twoDateMatch: boolean): boolean => {
    let any = false;
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (!free(start, end)) continue;
      const [d1, d2, desc, minus, amt, flag] = twoDateMatch ? [m[1], m[2], m[3], m[4], m[5], m[6]] : [m[1], m[1], m[2], m[3], m[4], m[5]];
      const txn = buildTransaction(d1, d2, desc, amt, minus ? '-' : flag, year, mappings);
      if (!txn) continue;
      taken.push([start, end]);
      found.push({ at: start, txn: { ...txn, cardholder } });
      any = true;
    }
    return any;
  };

  for (const dp of DATE_PATTERNS) {
    let foundTwoDate = false;
    if (twoDates) {
      // With a space before the amount first, then without (pdf.js sometimes runs text together)
      for (const sep of ['\\s+', '']) {
        if (collect(new RegExp(`${dp}\\s+${dp}\\s+(.+?)${sep}${AMOUNT}`, 'g'), true)) foundTwoDate = true;
      }
    }
    // Only one date per line if no line had two
    if (!foundTwoDate) {
      for (const sep of ['\\s+', '']) collect(new RegExp(`${dp}\\s+(.+?)${sep}${AMOUNT}`, 'g'), false);
    }
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.txn);
}

/** The statement's own totals, where it prints them. `labels` are this card's own wording, learned by Claude. */
function extractTotals(text: string, labels?: CardProfile['totalsLabels']): StatementTotals | undefined {
  const flat = text.replace(/\s+/g, ' ');
  const num = (re: RegExp) => {
    const m = flat.match(re);
    return m ? parseFloat(m[1].replace(/,/g, '')) : undefined;
  };
  const byLabel = (label?: string) => {
    if (!label?.trim()) return undefined;
    const l = label.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    return num(new RegExp(`${l}\\s*[+=-]?\\s*\\$?([\\d,]+\\.\\d{2})`, 'i'));
  };
  // This card's own wording first, then BMO's, then the shorter labels other banks use (CIBC and others)
  const purchases = byLabel(labels?.purchases) ?? num(/Purchases and other charges\s*\+?\s*\$?([\d,]+\.\d{2})/i)
    ?? num(/\b(?:New |Total )?Purchases\s*\+?\s*\$?([\d,]+\.\d{2})/i);
  const credits = byLabel(labels?.credits) ?? num(/Payments and (?:other )?credits\s*-?\s*\$?([\d,]+\.\d{2})/i)
    ?? num(/\bTotal (?:payments and )?credits\s*-?\s*\$?([\d,]+\.\d{2})/i);
  return purchases == null && credits == null ? undefined : { purchases, credits };
}

export interface TotalsCheck {
  purchases: { statement: number; found: number } | null;
  credits: { statement: number; found: number } | null;
  ok: boolean;
}

/** Do the lines found add up to what the statement says? Null parts weren't printed on the statement. */
export function checkTotals(parsed: Pick<ParsedStatement, 'transactions' | 'totals'>): TotalsCheck {
  const cents = (n: number) => Math.round(n * 100);
  const sum = (credit: boolean) => parsed.transactions.filter((t) => t.isCredit === credit).reduce((s, t) => s + cents(t.amount), 0) / 100;
  const part = (statement: number | undefined, credit: boolean) => (statement == null ? null : { statement, found: sum(credit) });
  const purchases = part(parsed.totals?.purchases, false);
  const credits = part(parsed.totals?.credits, true);
  const same = (p: { statement: number; found: number } | null) => !p || cents(p.statement) === cents(p.found);
  return { purchases, credits, ok: same(purchases) && same(credits) };
}

/** "Card number: XXXX XXXX XXXX 1234 MR ALEX MORGAN" → the last four digits on that cardholder's card */
function cardEndingFor(text: string, holderPattern: string): string | undefined {
  const name = holderPattern.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return new RegExp(`Card number:?\\s*(?:[X*•]{4}\\s*){1,3}(\\d{4})\\s+${name}\\b`, 'i').exec(text)?.[1];
}

// ============================================================
// Bank detection
// ============================================================

type Bank = 'bmo' | 'generic';

function detectBank(text: string): Bank {
  const lower = text.toLowerCase();
  if (lower.includes('bank of montreal') || lower.includes('bmo')) return 'bmo';
  return 'generic';
}

// ============================================================
// Main entry point
// ============================================================

export async function parseStatement(
  data: Uint8Array,
  mappings: CategoryMapping[],
  cardProfile?: CardProfile
): Promise<ParsedStatement> {
  return parseStatementText(await extractText(data), mappings, cardProfile);
}

/** Parse a statement's text (already pulled out of the PDF). Separate from parseStatement so it can be tested without a PDF. */
export function parseStatementText(
  text: string,
  mappings: CategoryMapping[],
  cardProfile?: CardProfile
): ParsedStatement {
  // If we have a card profile, use profile-aware parsing
  if (cardProfile) {
    return parseWithProfile(text, mappings, cardProfile);
  }

  // Legacy path: auto-detect bank
  const bank = detectBank(text);
  if (bank === 'bmo') {
    return parseBMO(text, mappings);
  }
  return parseGeneric(text, mappings);
}

// ============================================================
// BMO-specific parser (preserved from original)
// ============================================================

function parseBMO(text: string, mappings: CategoryMapping[]): ParsedStatement {
  const stmtDateMatch = text.match(/Statement date\s+([A-Z][a-z]+\.?\s+\d+,\s+\d{4})/);
  const stmtDate = stmtDateMatch ? stmtDateMatch[1] : '';

  const periodMatch = text.match(/Statement period\s+([A-Z][a-z]+\.?\s+\d+,\s+\d{4})\s*-\s*([A-Z][a-z]+\.?\s+\d+,\s+\d{4})/);
  let periodStart = '';
  let periodEnd = '';
  let year = new Date().getFullYear();

  if (periodMatch) {
    periodStart = periodMatch[1];
    periodEnd = periodMatch[2];
    const yearMatch = periodEnd.match(/(\d{4})/);
    if (yearMatch) year = parseInt(yearMatch[1]);
  }

  const balanceMatch = text.match(/Total balance\s+\$([\d,]+\.\d{2})/);
  const totalBalance = balanceMatch ? parseFloat(balanceMatch[1].replace(/,/g, '')) : 0;

  const transactions: ParsedTransaction[] = [];
  const fullText = text.replace(/\n/g, ' ');

  // Each cardholder's charges sit under a heading like "MR FIRST LAST" and end at "Subtotal for MR FIRST LAST"
  // (or where the next card starts). Found from the statement itself, so no names live in the code.
  const heads: { title: string; name: string; at: number; from: number }[] = [];
  const headingRe = /\b(MR|MRS|MS|MISS|MX|DR)\.?\s+([A-Z][A-Z'-]+(?:\s+[A-Z][A-Z'-]+){1,3})\b(?=[\s\S]*?Subtotal for \1\.?\s+\2)/g;
  let h: RegExpExecArray | null;
  while ((h = headingRe.exec(fullText)) !== null) {
    const name = h[2].replace(/\s+/g, ' ');
    if (heads.some((x) => x.name === name)) continue;
    heads.push({ title: h[1], name, at: h.index, from: h.index + h[0].length });
  }
  const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sections = heads.map((x, i) => {
    const sub = new RegExp(`Subtotal for ${x.title}\\.?\\s+${esc(x.name).replace(/ /g, '\\s+')}`).exec(fullText.slice(x.from));
    const next = heads[i + 1]?.at ?? fullText.length;
    const stop = sub ? Math.min(x.from + sub.index, next > x.from ? next : Infinity) : next;
    return { name: x.name, text: fullText.slice(x.from, stop) };
  });
  const titleCase = (n: string) => n.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase());

  const parseSection = (sectionText: string, cardholder: string) => {
    transactions.push(...scanTransactions(sectionText, year, mappings, cardholder, true));
  };

  const cardEndings: Record<string, string> = {};
  for (const [i, s] of sections.entries()) {
    parseSection(s.text, titleCase(s.name));
    const ending = cardEndingFor(fullText, `${heads[i].title} ${s.name}`);
    if (ending) cardEndings[ending] = titleCase(s.name);
  }

  if (transactions.length === 0) {
    const txnArea = fullText.match(/Transactions since your last statement([\s\S]*?)(?:Trade-marks|Page\s+\d+\s+of)/);
    if (txnArea) parseSection(txnArea[1], 'Primary');
  }

  let periodStartIso = periodStart ? normalizeDate(periodStart, year) : '';
  let periodEndIso = periodEnd ? normalizeDate(periodEnd, year) : '';
  if (periodStartIso && periodEndIso) {
    ({ periodStart: periodStartIso, periodEnd: periodEndIso } = reconcileBillingPeriod(periodStartIso, periodEndIso));
  }
  const statementDate = normalizeDate(stmtDate, year);
  fitDatesToPeriod(transactions, periodStartIso, periodEndIso || statementDate);

  return {
    statementDate,
    periodStart: periodStartIso,
    periodEnd: periodEndIso,
    totalBalance,
    transactions,
    totals: extractTotals(text),
    ...(Object.keys(cardEndings).length ? { cardEndings } : {}),
  };
}

// ============================================================
// Generic parser — works with any bank's statement
// ============================================================

function parseGeneric(text: string, mappings: CategoryMapping[]): ParsedStatement {
  const year = detectYear(text);
  const fullText = text.replace(/\n/g, ' ');

  // Try to extract statement metadata
  const statementDate = extractStatementDate(fullText, year);
  const { periodStart, periodEnd } = extractPeriod(fullText, year);
  const totalBalance = extractBalance(fullText);

  const transactions = scanTransactions(fullText, year, mappings, 'Primary', true);

  let periodStartOut = periodStart;
  let periodEndOut = periodEnd;
  if (periodStartOut && periodEndOut) {
    ({ periodStart: periodStartOut, periodEnd: periodEndOut } = reconcileBillingPeriod(periodStartOut, periodEndOut));
  }
  fitDatesToPeriod(transactions, periodStartOut, periodEndOut || statementDate);

  // Newest first
  transactions.sort((a, b) => b.transDate.localeCompare(a.transDate));

  return {
    statementDate,
    periodStart: periodStartOut,
    periodEnd: periodEndOut,
    totalBalance,
    transactions,
    totals: extractTotals(text),
  };
}



function buildTransaction(
  dateStr1: string,
  dateStr2: string,
  description: string,
  amountStr: string,
  creditFlag: string | undefined,
  year: number,
  mappings: CategoryMapping[]
): ParsedTransaction | null {
  const amount = parseFloat(amountStr.replace(/,/g, ''));
  if (isNaN(amount) || amount <= 0) return null;

  // A foreign purchase's own currency and rate stay out of the name
  const desc = description.replace(FX_PREFIX, '').replace(FX_DETAIL, ' ').replace(/\s{2,}/g, ' ').trim();

  // Headings and totals, not purchases
  if (desc.length < 3) return null;
  if (NOT_A_TRANSACTION.some((re) => re.test(desc))) return null;

  // Some banks list payments under their own heading with no credit marker; a payment is always a credit
  const isCredit = creditFlag === 'CR' || creditFlag === 'cr' || creditFlag === '-' || isPaymentLine(desc);

  const transDate = normalizeDate(dateStr1, year);
  const postingDate = normalizeDate(dateStr2, year);

  // Validate dates look reasonable
  if (!/^\d{4}-\d{2}-\d{2}$/.test(transDate)) return null;

  const { category, confirmed } = categorizeTransaction(desc, mappings);

  return {
    transDate,
    postingDate,
    description: desc,
    amount,
    isCredit,
    cardholder: 'Primary',
    category,
    confirmed,
  };
}

// ---- Metadata extraction helpers ----

function extractStatementDate(text: string, year: number): string {
  // Try various "statement date" patterns
  const patterns = [
    /statement\s+date[:\s]+([A-Z][a-z]+\.?\s+\d{1,2},?\s+\d{4})/i,
    /statement\s+date[:\s]+(\d{2}[/-]\d{2}[/-]\d{4})/i,
    /closing\s+date[:\s]+([A-Z][a-z]+\.?\s+\d{1,2},?\s+\d{4})/i,
    /closing\s+date[:\s]+(\d{2}[/-]\d{2}[/-]\d{4})/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return normalizeDate(m[1], year);
  }
  return '';
}

function extractPeriod(text: string, year: number): { periodStart: string; periodEnd: string } {
  const patterns = [
    /(?:statement\s+period|billing\s+period|period)[:\s]+([A-Z][a-z]+\.?\s+\d{1,2},?\s+\d{4})\s*[-–to]+\s*([A-Z][a-z]+\.?\s+\d{1,2},?\s+\d{4})/i,
    /(?:statement\s+period|billing\s+period|period)[:\s]+(\d{2}[/-]\d{2}[/-]\d{4})\s*[-–to]+\s*(\d{2}[/-]\d{2}[/-]\d{4})/i,
    /from\s+([A-Z][a-z]+\.?\s+\d{1,2},?\s+\d{4})\s+to\s+([A-Z][a-z]+\.?\s+\d{1,2},?\s+\d{4})/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return { periodStart: normalizeDate(m[1], year), periodEnd: normalizeDate(m[2], year) };
  }
  return { periodStart: '', periodEnd: '' };
}

function extractBalance(text: string): number {
  const patterns = [
    /(?:total|new)\s+balance[:\s]+\$?([\d,]+\.\d{2})/i,
    /(?:amount\s+due|balance\s+due)[:\s]+\$?([\d,]+\.\d{2})/i,
    /(?:closing\s+balance)[:\s]+\$?([\d,]+\.\d{2})/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return parseFloat(m[1].replace(/,/g, ''));
  }
  return 0;
}

// ============================================================
// Profile-aware parser — uses AI-generated card profile
// ============================================================

function parseWithProfile(
  text: string,
  mappings: CategoryMapping[],
  profile: CardProfile
): ParsedStatement {
  const year = detectYear(text);
  const fullText = text.replace(/\n/g, ' ');

  const statementDate = extractStatementDate(fullText, year);
  const { periodStart, periodEnd } = extractPeriod(fullText, year);
  const totalBalance = extractBalance(fullText);

  // Build cardholder sections if the statement has them
  const sections: Array<{ cardholder: string; text: string }> = [];

  if (profile.hasSections && profile.cardholderPatterns.length > 0) {
    // Find each cardholder's section: look for "Card number: XXXX ... PATTERN" as section start
    // to avoid matching the name in the mailing address or other non-transaction areas
    for (let i = 0; i < profile.cardholderPatterns.length; i++) {
      const pattern = profile.cardholderPatterns[i];
      const displayName = profile.cardholders[i] || pattern;
      const patternEscaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

      // Match from "Card number: ... PATTERN" to "Subtotal for PATTERN"
      const sectionRegex = new RegExp(
        `Card number:.*?${patternEscaped}([\\s\\S]*?)(?:Subtotal for ${patternEscaped}|$)`,
        'i'
      );
      const sectionMatch = fullText.match(sectionRegex);
      if (sectionMatch) {
        sections.push({ cardholder: displayName, text: sectionMatch[1] });
      }
    }
  }

  // A joint card's sections use BMO's wording; other banks' won't match, and then nothing says whose each line is
  const unsplit = profile.hasSections && profile.cardholderPatterns.length > 1 && sections.length === 0;
  // If no sections found, treat entire text as one section
  if (sections.length === 0) {
    const defaultCardholder = profile.cardholders[0] || 'Primary';
    sections.push({ cardholder: defaultCardholder, text: fullText });
  }

  const transactions = sections.flatMap((section) =>
    scanTransactions(section.text, year, mappings, section.cardholder, profile.useTwoDateFormat));

  const cardEndings: Record<string, string> = {};
  profile.cardholderPatterns.forEach((pattern, i) => {
    const ending = pattern ? cardEndingFor(fullText, pattern) : undefined;
    if (ending) cardEndings[ending] = profile.cardholders[i] || pattern;
  });

  let periodStartOut = periodStart;
  let periodEndOut = periodEnd;
  if (periodStartOut && periodEndOut) {
    ({ periodStart: periodStartOut, periodEnd: periodEndOut } = reconcileBillingPeriod(periodStartOut, periodEndOut));
  }
  fitDatesToPeriod(transactions, periodStartOut, periodEndOut || statementDate);

  // Newest first
  transactions.sort((a, b) => b.transDate.localeCompare(a.transDate));

  return {
    statementDate,
    periodStart: periodStartOut,
    periodEnd: periodEndOut,
    totalBalance,
    transactions,
    totals: extractTotals(text, profile.totalsLabels),
    ...(Object.keys(cardEndings).length ? { cardEndings } : {}),
    ...(unsplit ? { unsplit } : {}),
  };
}
