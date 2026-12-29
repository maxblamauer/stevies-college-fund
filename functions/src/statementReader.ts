import { z } from 'zod';

/** Reading a whole statement with Claude: what to ask, and the answer's shape. Used by readStatement in index.ts. */

export const ReadStatementInput = z.object({
  pdfText: z.string().min(1, 'pdfText is required').max(200_000, 'Statement is too long'),
  /** Names as the statement prints them, and the names the app shows, in the same order */
  cardholderPatterns: z.array(z.string().max(100)).max(10),
  cardholders: z.array(z.string().max(100)).max(10),
});

export function statementRequest({ pdfText, cardholderPatterns, cardholders }: z.infer<typeof ReadStatementInput>) {
  const names = cardholders.length ? cardholders : ['Primary'];
  const isoDay = z.string().describe('YYYY-MM-DD');

  const schema = z.object({
    statementDate: isoDay,
    periodStart: isoDay,
    periodEnd: isoDay,
    totals: z.object({
      purchases: z.number().describe('The total of new purchases the summary prints, or 0 if it prints none'),
      credits: z.number().describe('The total of payments and credits the summary prints, as a positive number, or 0 if it prints none'),
    }),
    totalsLabels: z.object({ purchases: z.string(), credits: z.string() }),
    cardEndings: z.array(z.object({ ending: z.string(), cardholder: z.enum(names as [string, ...string[]]) })),
    transactions: z.array(z.object({
      transDate: isoDay,
      postingDate: isoDay,
      description: z.string(),
      amount: z.number().describe('Positive, in Canadian dollars'),
      isCredit: z.boolean(),
      cardholder: z.enum(names as [string, ...string[]]),
    })),
  });

  const holders = cardholders.length
    ? `Cardholders (statement text → name to use): ${cardholders.map((c, i) => `"${cardholderPatterns[i] ?? c}" → "${c}"`).join(', ')}.`
    : 'Use "Primary" as the cardholder for every line.';

  const prompt =
    `This is the text of a credit card statement, pulled out of a PDF (columns may run together).
Read EVERY transaction line. Don't skip any, and keep two identical lines as two lines.

- description: the merchant text exactly as printed, without the dates or amount. Leave out any foreign-currency amount and exchange rate.
- amount: the Canadian dollar amount, always positive. For foreign purchases use the Canadian amount, not the foreign one.
- isCredit: true for refunds, credits and payments (marked e.g. "CR", a minus sign, or listed under payments/credits).
- Dates: full YYYY-MM-DD. The statement period tells you the year; a December-to-January statement has both years.
- ${holders} The statement may group lines under each cardholder's heading; "cardEndings" are the last 4 card digits printed for each cardholder, if any.
- totals: from the account summary. totalsLabels: the exact labels printed before those totals ("" if not printed).
Leave out headings, subtotals, interest and fee summaries, and the account summary itself.

<statement>
${pdfText}
</statement>`;
  return { prompt, schema };
}

export type ReadStatementResult = z.infer<ReturnType<typeof statementRequest>['schema']>;

/** Drop lines Claude couldn't date or price, and endings that aren't four digits */
export function tidyStatement(result: ReadStatementResult): ReadStatementResult {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  result.transactions = result.transactions.filter((t) => day.test(t.transDate) && t.amount > 0 && t.description.trim());
  for (const t of result.transactions) if (!day.test(t.postingDate)) t.postingDate = t.transDate;
  result.cardEndings = result.cardEndings.filter((e) => /^\d{4}$/.test(e.ending));
  return result;
}
