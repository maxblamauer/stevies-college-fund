import { z } from 'zod';

/** Reading a paystub with Claude: what to ask, and the answer's shape. Used by readPaystub in index.ts. */

export const ReadPaystubInput = z.object({
  // About 7 MB of file at most
  fileBase64: z.string().min(1, 'fileBase64 is required').max(10_000_000, 'File is too large'),
  mediaType: z.enum(['application/pdf', 'image/png', 'image/jpeg', 'image/webp'], { message: 'Upload a PDF or a picture' }),
});

const money = z.number().describe('Dollars, positive, 0 if not printed');

export const paystubSchema = z.object({
  isPaystub: z.boolean().describe('false if this is not a pay statement'),
  employer: z.string(),
  jobTitle: z.string().describe('The employee\'s job title or position if printed, or ""'),
  payDate: z.string().describe('YYYY-MM-DD, the day this pay was paid (cheque or deposit date)'),
  periodStart: z.string().describe('YYYY-MM-DD, or ""'),
  periodEnd: z.string().describe('YYYY-MM-DD, or ""'),
  earnings: z.array(z.object({
    label: z.string(),
    current: money,
    ytd: money,
    kind: z.enum(['cash', 'taxableBenefit']),
    regular: z.boolean(),
  })),
  deductions: z.array(z.object({
    label: z.string(),
    current: money,
    ytd: money,
    kind: z.enum(['incomeTax', 'cpp', 'cpp2', 'ei', 'beforeTax', 'afterTax']),
  })),
  grossCurrent: money,
  grossYtd: money,
  netCurrent: money,
});

export type ReadPaystubResult = z.infer<typeof paystubSchema>;

export const PAYSTUB_PROMPT = `This is a Canadian paystub (pay statement) for someone working in Ontario. Read it into the fields asked for, using the "current" (this pay) and "year to date" columns exactly as printed.

- earnings: every earnings line. kind "cash" for pay actually paid (salary, regular hours, overtime, vacation pay, bonus, stat holiday, retro pay), "taxableBenefit" for taxable benefits that aren't paid in cash (employer-paid life insurance, AD&D, taxable allowances shown as benefits). regular: true for pay that comes every paycheque (salary, regular hours), false for one-offs and pay that changes (overtime, bonus, commission, retro, vacation payout, shift premiums, stat pay).
- deductions: every amount taken off the employee's pay. kind:
  - "incomeTax": federal tax, provincial tax, or combined income tax (list each line printed)
  - "cpp": CPP / Canada Pension Plan (the first contribution). If CPP and CPP2 are printed as one line, use "cpp" for it.
  - "cpp2": CPP2 / second additional CPP contribution
  - "ei": EI / Employment Insurance
  - "beforeTax": taken off before tax: registered pension plan (RPP, DB or DC pension), group RRSP, union dues
  - "afterTax": everything else taken off: benefit premiums (health, dental, LTD), parking, charity, share purchase, TFSA, social club, garnishments
  Leave out amounts the employer pays (employer contributions, employer CPP/EI) and the bank deposit split.
- grossCurrent, grossYtd: total gross earnings as printed. netCurrent: net pay / take-home for this pay.
- Amounts are positive numbers in dollars, without $ or commas.

Do not copy the employee's SIN, address, employee number or bank account into any field.`;

/** Nine digits, as a SIN is printed (123 456 789, 123-456-789, 123456789) */
const SIN = /\b\d{3}[ -]?\d{3}[ -]?\d{3}\b/g;

/** Text from the paystub, without anything that looks like a SIN, and short */
export function scrubText(s: string, max = 80): string {
  return s.replace(SIN, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Drop empty lines Claude may return, and anything that looks like a SIN from the text it copied */
export function tidyPaystub(r: ReadPaystubResult): ReadPaystubResult {
  r.employer = scrubText(r.employer);
  r.jobTitle = scrubText(r.jobTitle ?? '');
  r.earnings = r.earnings
    .map((e) => ({ ...e, label: scrubText(e.label) }))
    .filter((e) => e.label && (e.current > 0 || e.ytd > 0));
  r.deductions = r.deductions
    .map((d) => ({ ...d, label: scrubText(d.label) }))
    .filter((d) => d.label && (d.current > 0 || d.ytd > 0));
  return r;
}
