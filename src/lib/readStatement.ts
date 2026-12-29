import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';
import { categorizeTransaction, type CategoryMapping } from './categorize';
import { checkTotals, extractText, parseStatementText, type ParsedStatement, type ParsedTransaction, type StatementTotals, type TotalsCheck } from './parser';
import type { CardProfile } from '../types';

/** What the readStatement function (functions/src/index.ts) sends back */
interface ClaudeStatement {
  statementDate: string;
  periodStart: string;
  periodEnd: string;
  /** 0 when the statement doesn't print that total */
  totals: { purchases: number; credits: number };
  totalsLabels: { purchases: string; credits: string };
  cardEndings: { ending: string; cardholder: string }[];
  transactions: Omit<ParsedTransaction, 'category' | 'confirmed'>[];
}

export interface ReadResult {
  parsed: ParsedStatement;
  check: TotalsCheck;
  /** 'claude' when the app's own reading didn't add up and Claude's did better */
  readBy: 'app' | 'claude';
  /** The totals wording Claude found, to remember on the card for next time */
  learnedLabels?: { purchases?: string; credits?: string };
}

/** How far off the totals are, in cents; 0 when they match or the statement prints none */
function miss(check: TotalsCheck): number {
  const off = (p: TotalsCheck['purchases']) => (p ? Math.abs(Math.round(p.statement * 100) - Math.round(p.found * 100)) : 0);
  return off(check.purchases) + off(check.credits);
}

/** Choose between the app's reading and Claude's: the one closer to the statement's totals; the app's on a tie */
export function pickReading(app: TotalsCheck, appCount: number, claude: TotalsCheck, claudeCount: number): 'app' | 'claude' {
  if (appCount === 0) return claudeCount > 0 ? 'claude' : 'app';
  return miss(claude) < miss(app) ? 'claude' : 'app';
}

/**
 * Read a statement PDF. The app's own reading first (free, instant, stays on the device). If its lines don't
 * add up to the statement's totals, or it found none, the statement's text goes to Claude to read line by line,
 * and whichever reading is closer to the totals is used.
 */
export async function readStatement(data: Uint8Array, mappings: CategoryMapping[], profile?: CardProfile): Promise<ReadResult> {
  const text = await extractText(data);
  const parsed = parseStatementText(text, mappings, profile);
  const check = checkTotals(parsed);
  if (check.ok && parsed.transactions.length > 0) return { parsed, check, readBy: 'app' };

  let claude: ClaudeStatement;
  try {
    const call = httpsCallable<{ pdfText: string; cardholderPatterns: string[]; cardholders: string[] }, ClaudeStatement>(
      functions, 'readStatement', { timeout: 180_000 });
    claude = (await call({
      pdfText: text,
      cardholderPatterns: profile?.cardholderPatterns ?? [],
      cardholders: profile?.cardholders ?? [],
    })).data;
  } catch (err) {
    console.error('Claude couldn’t read the statement; keeping the app’s reading:', err);
    return { parsed, check, readBy: 'app' };
  }

  const totals: StatementTotals | undefined = parsed.totals ?? (
    claude.totals.purchases > 0 || claude.totals.credits > 0
      ? { purchases: claude.totals.purchases || undefined, credits: claude.totals.credits || undefined }
      : undefined);
  const transactions: ParsedTransaction[] = claude.transactions.map((t) => ({
    ...t,
    cardholder: t.cardholder || profile?.cardholders[0] || 'Primary',
    ...categorizeTransaction(t.description, mappings),
  }));
  const cardEndings = Object.fromEntries(claude.cardEndings.map((e) => [e.ending, e.cardholder]));
  const byClaude: ParsedStatement = {
    statementDate: parsed.statementDate || claude.statementDate,
    periodStart: parsed.periodStart || claude.periodStart,
    periodEnd: parsed.periodEnd || claude.periodEnd,
    totalBalance: parsed.totalBalance,
    transactions: transactions.sort((a, b) => b.transDate.localeCompare(a.transDate)),
    totals,
    ...(Object.keys(cardEndings).length ? { cardEndings } : parsed.cardEndings ? { cardEndings: parsed.cardEndings } : {}),
  };
  const claudeCheck = checkTotals(byClaude);
  const appCheck = checkTotals({ ...parsed, totals });
  const learnedLabels = claude.totalsLabels.purchases || claude.totalsLabels.credits
    ? { purchases: claude.totalsLabels.purchases || undefined, credits: claude.totalsLabels.credits || undefined }
    : undefined;

  return pickReading(appCheck, parsed.transactions.length, claudeCheck, transactions.length) === 'claude'
    ? { parsed: byClaude, check: claudeCheck, readBy: 'claude', learnedLabels }
    : { parsed: { ...parsed, totals }, check: appCheck, readBy: 'app', learnedLabels };
}
