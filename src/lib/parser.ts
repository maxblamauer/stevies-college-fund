import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import { categorizeTransaction } from './categorize';
import type { CategoryMapping } from './categorize';
import { reconcileBillingPeriod } from './statementPeriod';
import type { CardProfile } from '../types';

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
export function fitDatesToPeriod(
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

  const dateP = '([A-Z][a-z]+\\.?\\s+\\d{1,2})';
  const amtP = '([\\d,]+\\.\\d{2})\\s*(CR)?';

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

  function parseSection(sectionText: string, cardholder: string) {
    const regex = new RegExp(
      dateP + '\\s+' + dateP + '\\s+' + '(.+?)\\s+' + amtP, 'g'
    );
    let match;
    while ((match = regex.exec(sectionText)) !== null) {
      const transDate = match[1];
      const postDate = match[2];
      const description = match[3].trim().replace(/\s{2,}/g, ' ');
      const amount = parseFloat(match[4].replace(/,/g, ''));
      const isCredit = match[5] === 'CR';

      if (/^TRANS DATE/i.test(description)) continue;
      if (/^Page\s+\d/i.test(description)) continue;

      const { category, confirmed } = categorizeTransaction(description, mappings);
      transactions.push({
        transDate: normalizeDate(transDate, year),
        postingDate: normalizeDate(postDate, year),
        description, amount, isCredit, cardholder, category, confirmed,
      });
    }
  }

  for (const s of sections) parseSection(s.text, titleCase(s.name));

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

  // ---- Transaction extraction ----
  // Strategy: find all occurrences of "date description amount" patterns.
  // We try multiple date formats and amount patterns.

  const transactions: ParsedTransaction[] = [];
  const seen = new Set<string>(); // deduplicate

  // Date patterns to try (named groups for clarity)
  const datePatterns = [
    // "Jan 15" or "Jan. 15"
    '([A-Z][a-z]+\\.?\\s+\\d{1,2})',
    // "01/15" or "01-15"
    '(\\d{2}[/\\-]\\d{2})',
    // "2026-01-15"
    '(\\d{4}-\\d{2}-\\d{2})',
  ];

  // Amount pattern: optional $, digits with commas, decimal, optional CR/- suffix
  const amtPattern = '\\$?([\\d,]+\\.\\d{2})\\s*(CR|cr|-)?';

  for (const dp of datePatterns) {
    let foundTwoDate = false;

    // Try: date date description amount (two-date format like BMO)
    // First with whitespace before amount, then without (pdfjs sometimes merges text)
    for (const sep of ['\\s+', '']) {
      const twoDateRegex = new RegExp(
        dp + '\\s+' + dp + '\\s+' + '(.+?)' + sep + amtPattern, 'g'
      );
      let match;
      while ((match = twoDateRegex.exec(fullText)) !== null) {
        const txn = buildTransaction(match[1], match[2], match[3], match[4], match[5], year, mappings);
        if (txn && !seen.has(txn.key)) {
          seen.add(txn.key);
          transactions.push(txn.parsed);
          foundTwoDate = true;
        }
      }
    }

    // Only try single-date if two-date didn't find anything
    if (!foundTwoDate) {
      for (const sep of ['\\s+', '']) {
        const oneDateRegex = new RegExp(
          dp + '\\s+' + '(.+?)' + sep + amtPattern, 'g'
        );
        let match;
        while ((match = oneDateRegex.exec(fullText)) !== null) {
          const txn = buildTransaction(match[1], match[1], match[2], match[3], match[4], year, mappings);
          if (txn && !seen.has(txn.key)) {
            seen.add(txn.key);
            transactions.push(txn.parsed);
          }
        }
      }
    }
  }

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
): { parsed: ParsedTransaction; key: string } | null {
  const amount = parseFloat(amountStr.replace(/,/g, ''));
  if (isNaN(amount) || amount <= 0) return null;

  const desc = description.replace(/\s{2,}/g, ' ').trim();

  // Filter out header/footer noise
  if (desc.length < 3) return null;
  if (/^(TRANS|DATE|POST|DESCRIPTION|AMOUNT|BALANCE|PAGE|TOTAL|SUBTOTAL|OPENING|CLOSING|PREVIOUS|NEW|MINIMUM|PAYMENT|CREDIT LIMIT)/i.test(desc)) return null;
  if (/^\d+\s+of\s+\d+$/i.test(desc)) return null;

  const isCredit = creditFlag === 'CR' || creditFlag === 'cr' || creditFlag === '-';

  const transDate = normalizeDate(dateStr1, year);
  const postingDate = normalizeDate(dateStr2, year);

  // Validate dates look reasonable
  if (!/^\d{4}-\d{2}-\d{2}$/.test(transDate)) return null;

  const { category, confirmed } = categorizeTransaction(desc, mappings);

  const key = `${transDate}|${postingDate}|${desc}|${amount}`;

  return {
    key,
    parsed: {
      transDate,
      postingDate,
      description: desc,
      amount,
      isCredit,
      cardholder: 'Primary',
      category,
      confirmed,
    },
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

  // If no sections found, treat entire text as one section
  if (sections.length === 0) {
    const defaultCardholder = profile.cardholders[0] || 'Primary';
    sections.push({ cardholder: defaultCardholder, text: fullText });
  }

  // Parse transactions from each section
  const transactions: ParsedTransaction[] = [];
  const seen = new Set<string>();

  const datePatterns = [
    '([A-Z][a-z]+\\.?\\s+\\d{1,2})',
    '(\\d{2}[/\\-]\\d{2})',
    '(\\d{4}-\\d{2}-\\d{2})',
  ];
  const amtPattern = '\\$?([\\d,]+\\.\\d{2})\\s*(CR|cr|-)?';

  for (const section of sections) {
    for (const dp of datePatterns) {
      let foundTwoDate = false;

      if (profile.useTwoDateFormat) {
        // Try with whitespace before amount first, then allow no-space (pdfjs sometimes merges text)
        const twoDateRegexes = [
          new RegExp(dp + '\\s+' + dp + '\\s+' + '(.+?)\\s+' + amtPattern, 'g'),
          new RegExp(dp + '\\s+' + dp + '\\s+' + '(.+?)' + amtPattern, 'g'),
        ];
        for (const twoDateRegex of twoDateRegexes) {
          let match;
          while ((match = twoDateRegex.exec(section.text)) !== null) {
            const txn = buildTransaction(match[1], match[2], match[3], match[4], match[5], year, mappings);
            if (txn && !seen.has(txn.key)) {
              seen.add(txn.key);
              transactions.push({ ...txn.parsed, cardholder: section.cardholder });
              foundTwoDate = true;
            }
          }
        }
      }

      // Only try single-date if two-date didn't find anything
      if (!foundTwoDate) {
        const oneDateRegexes = [
          new RegExp(dp + '\\s+' + '(.+?)\\s+' + amtPattern, 'g'),
          new RegExp(dp + '\\s+' + '(.+?)' + amtPattern, 'g'),
        ];
        for (const oneDateRegex of oneDateRegexes) {
          let match;
          while ((match = oneDateRegex.exec(section.text)) !== null) {
            const txn = buildTransaction(match[1], match[1], match[2], match[3], match[4], year, mappings);
            if (txn && !seen.has(txn.key)) {
              seen.add(txn.key);
              transactions.push({ ...txn.parsed, cardholder: section.cardholder });
            }
          }
        }
      }
    }
  }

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
  };
}
