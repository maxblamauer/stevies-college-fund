import { describe, expect, it, vi } from 'vitest';

// The parser loads pdf.js at import time; these tests only parse text, so stub it out.
vi.mock('pdfjs-dist', () => ({ getDocument: vi.fn(), GlobalWorkerOptions: {} }));

import { checkTotals, parseStatementText } from './parser';
import type { CardProfile } from '../types';
import { buildStatementYearMap, spendingMonth, transactionYear } from './spendingMonth';

/** Statement text as pdf.js gives it: one line per text run. Made-up names and amounts. */
const lines = (...l: string[]) => l.join('\n');

const BMO = lines(
  'BMO Bank of Montreal Mastercard',
  'Statement date Nov. 3, 2026 Statement period Oct. 4, 2026 - Nov. 3, 2026',
  'Total balance $1,234.56',
  'MR ALEX MORGAN Card number XXXX XXXX XXXX 1234',
  'TRANS DATE POSTING DATE DESCRIPTION AMOUNT ($)',
  'Oct. 5 Oct. 7 NO FRILLS #3121 HAMILTON ON 45.67',
  'Oct. 28 Oct. 29 AMAZON.CA*AB12CD AMAZON.CA 1,020.00',
  'Nov. 2 Nov. 3 PAYMENT RECEIVED - THANK YOU 500.00 CR',
  'Subtotal for MR ALEX MORGAN 565.67',
  'MS SAM LEE Card number XXXX XXXX XXXX 5678',
  'Oct. 10 Oct. 11 SHELL C12345 TORONTO ON 60.00',
  'Subtotal for MS SAM LEE 60.00',
);

describe('BMO statements', () => {
  const parsed = parseStatementText(BMO, []);

  it('reads the statement date, period and balance', () => {
    expect(parsed.statementDate).toBe('2026-11-03');
    expect(parsed.periodStart).toBe('2026-10-04');
    expect(parsed.periodEnd).toBe('2026-11-03');
    expect(parsed.totalBalance).toBe(1234.56);
  });

  it('finds every transaction, with both dates and amounts over $1,000', () => {
    expect(parsed.transactions.map((t) => [t.transDate, t.postingDate, t.amount])).toEqual([
      ['2026-10-05', '2026-10-07', 45.67],
      ['2026-10-28', '2026-10-29', 1020],
      ['2026-11-02', '2026-11-03', 500],
      ['2026-10-10', '2026-10-11', 60],
    ]);
  });

  it('puts each charge under the right cardholder', () => {
    expect(parsed.transactions.map((t) => t.cardholder)).toEqual(['Alex Morgan', 'Alex Morgan', 'Alex Morgan', 'Sam Lee']);
  });

  it('marks CR lines as credits', () => {
    expect(parsed.transactions.filter((t) => t.isCredit).map((t) => t.description)).toEqual(['PAYMENT RECEIVED - THANK YOU']);
  });

  it('categorizes from keywords, unconfirmed', () => {
    const [frills, amazon, payment, shell] = parsed.transactions;
    expect(frills).toMatchObject({ category: 'Groceries', confirmed: false });
    expect(amazon.category).toBe('Shopping - Online');
    expect(payment.category).toBe('Payment');
    expect(shell.category).toBe('Gas & Fuel');
  });

  it('uses saved merchant mappings first, as confirmed', () => {
    const withMapping = parseStatementText(BMO, [{ merchantPattern: 'amazon.ca', category: 'Shopping - Home' }]);
    expect(withMapping.transactions[1]).toMatchObject({ category: 'Shopping - Home', confirmed: true });
  });

  it('falls back to the whole transaction list when there are no cardholder sections', () => {
    const single = parseStatementText(
      lines(
        'BMO Mastercard',
        'Statement date Nov. 3, 2026 Statement period Oct. 4, 2026 - Nov. 3, 2026',
        'Transactions since your last statement',
        'Oct. 5 Oct. 7 NO FRILLS #3121 HAMILTON ON 45.67',
        'Page 2 of 3',
      ),
      [],
    );
    expect(single.transactions).toHaveLength(1);
    expect(single.transactions[0]).toMatchObject({ cardholder: 'Primary', amount: 45.67 });
  });
});

describe('statements that cross into a new year', () => {
  const DEC_JAN = lines(
    'BMO Bank of Montreal Mastercard',
    'Statement date Jan. 3, 2027 Statement period Dec. 4, 2026 - Jan. 3, 2027',
    'Total balance $100.00',
    'MR ALEX MORGAN Card number XXXX',
    'Dec. 5 Dec. 7 NO FRILLS #3121 HAMILTON ON 45.67',
    'Jan. 2 Jan. 3 SHELL C12345 TORONTO ON 54.33',
    'Subtotal for MR ALEX MORGAN 100.00',
  );

  it('keeps the billing period in order', () => {
    const parsed = parseStatementText(DEC_JAN, []);
    expect(parsed.periodStart).toBe('2026-12-04');
    expect(parsed.periodEnd).toBe('2027-01-03');
  });

  it('dates December charges in the previous year', () => {
    const parsed = parseStatementText(DEC_JAN, []);
    expect(parsed.transactions.map((t) => [t.transDate, t.postingDate])).toEqual([
      ['2026-12-05', '2026-12-07'],
      ['2027-01-02', '2027-01-03'],
    ]);
  });

  it('does the same for statements from other banks', () => {
    const parsed = parseStatementText(
      'Statement date: 01/15/2026 Statement period: 12/16/2025 to 01/15/2026 New balance: $15.25 12/20 STARBUCKS 5.25 01/03 GROCER 10.00',
      [],
    );
    expect(parsed.transactions.map((t) => t.transDate)).toEqual(['2026-01-03', '2025-12-20']);
  });

  it('moves January charges forward when the statement text gives the earlier year', () => {
    const parsed = parseStatementText(
      'Statement period: Dec 16, 2025 to Jan 15, 2026 Dec 20 STARBUCKS 5.25 Jan 3 GROCER 10.00',
      [],
    );
    expect(parsed.periodStart).toBe('2025-12-16');
    expect(parsed.periodEnd).toBe('2026-01-15');
    expect(parsed.transactions.map((t) => t.transDate)).toEqual(['2026-01-03', '2025-12-20']);
  });

  it('leaves a statement inside one year alone', () => {
    expect(parseStatementText(BMO, []).transactions.map((t) => t.transDate))
      .toEqual(['2026-10-05', '2026-10-28', '2026-11-02', '2026-10-10']);
  });

  describe('spending month of a statement that crosses New Year', () => {
    // A statement counts as the month holding most of its billing period. Purchase dates are
    // never shifted; every purchase follows its statement into that month's year.
    const parsed = parseStatementText(DEC_JAN, []);
    const stmt = { id: 's1', statementDate: parsed.statementDate, periodStart: parsed.periodStart, periodEnd: parsed.periodEnd };

    it('counts the Jan 3 statement and all its purchases as December spending', () => {
      expect(spendingMonth(stmt)).toBe('2026-12');
      const map = buildStatementYearMap([stmt]);
      expect(parsed.transactions.map((t) => transactionYear({ statementId: 's1', transDate: t.transDate }, map)))
        .toEqual(['2026', '2026']);
    });

    it('keeps the real purchase dates', () => {
      expect(parsed.transactions.map((t) => t.transDate)).toEqual(['2026-12-05', '2027-01-02']);
    });
  });
});

describe('other banks (generic parser)', () => {
  const GENERIC = 'Statement date: 03/15/2026 Statement period: 02/16/2026 to 03/15/2026 New balance: $1,015.25 '
    + '02/20 STARBUCKS 5.25 03/03 REFUND STORE 10.00 CR 03/04 BEST BUY 1,000.00';
  const parsed = parseStatementText(GENERIC, []);

  it('reads numeric dates and the balance', () => {
    expect(parsed.statementDate).toBe('2026-03-15');
    expect(parsed.periodStart).toBe('2026-02-16');
    expect(parsed.periodEnd).toBe('2026-03-15');
    expect(parsed.totalBalance).toBe(1015.25);
  });

  it('finds single-date transactions, newest first', () => {
    expect(parsed.transactions.map((t) => [t.transDate, t.description, t.amount, t.isCredit])).toEqual([
      ['2026-03-04', 'BEST BUY', 1000, false],
      ['2026-03-03', 'REFUND STORE', 10, true],
      ['2026-02-20', 'STARBUCKS', 5.25, false],
    ]);
  });

  it('skips header and total lines', () => {
    const p = parseStatementText('Statement date: 03/15/2026 03/01 TOTAL PURCHASES 99.00 03/02 PAYMENT DUE 50.00 03/03 COFFEE SHOP 4.00', []);
    expect(p.transactions.map((t) => t.description)).toEqual(['COFFEE SHOP']);
  });
});

describe('with a card profile', () => {
  const profile: CardProfile = {
    cardLabel: 'Joint card',
    bankName: 'BMO',
    cardholders: ['Alex Morgan', 'Sam Lee'],
    cardholderPatterns: ['MR ALEX MORGAN', 'MS SAM LEE'],
    hasSections: true,
    useTwoDateFormat: true,
    creditIndicator: 'CR',
  };
  const TEXT = lines(
    'Statement date Nov. 3, 2026 Statement period Oct. 4, 2026 - Nov. 3, 2026 Total balance $105.67',
    'Card number: XXXX 1234 MR ALEX MORGAN',
    'Oct. 5 Oct. 7 NO FRILLS #3121 HAMILTON ON 45.67',
    'Subtotal for MR ALEX MORGAN 45.67',
    'Card number: XXXX 5678 MS SAM LEE',
    'Oct. 10 Oct. 11 SHELL C12345 TORONTO ON 60.00',
    'Subtotal for MS SAM LEE 60.00',
  );

  it('splits transactions by the profile cardholders', () => {
    const parsed = parseStatementText(TEXT, [], profile);
    expect(parsed.transactions.map((t) => [t.description, t.cardholder])).toEqual([
      ['SHELL C12345 TORONTO ON', 'Sam Lee'],
      ['NO FRILLS #3121 HAMILTON ON', 'Alex Morgan'],
    ]);
    expect(parsed.totalBalance).toBe(105.67);
  });

  it('uses the first cardholder when the statement has no sections', () => {
    const parsed = parseStatementText(TEXT, [], { ...profile, hasSections: false });
    expect(new Set(parsed.transactions.map((t) => t.cardholder))).toEqual(new Set(['Alex Morgan']));
    expect(parsed.unsplit).toBeUndefined();
  });

  it('flags a joint card whose sections it couldn’t find (another bank’s wording)', () => {
    const other = TEXT.replace(/Card number: XXXX \d{4} /g, 'Cardholder ').replace(/Subtotal for/g, 'Total for');
    expect(parseStatementText(other, [], profile).unsplit).toBe(true);
    expect(parseStatementText(TEXT, [], profile).unsplit).toBeUndefined();
  });
});

describe('lines that used to go missing', () => {
  const profile: CardProfile = {
    cardLabel: 'Joint card',
    bankName: 'BMO',
    cardholders: ['Alex Morgan', 'Sam Lee'],
    cardholderPatterns: ['MR ALEX MORGAN', 'MS SAM LEE'],
    hasSections: true,
    useTwoDateFormat: true,
    creditIndicator: 'CR',
  };
  const TEXT = lines(
    'Statement date Nov. 3, 2026 Statement period Oct. 4, 2026 - Nov. 3, 2026',
    'Summary of your account Previous balance, Oct. 3, 2026 $500.00 Payments and credits -510.00 Purchases and other charges +198.30',
    'TRANS DATE POSTING DATE DESCRIPTION AMOUNT ($)',
    'Card number: XXXX XXXX XXXX 1234 MR ALEX MORGAN',
    'Oct. 5 Oct. 7 COFFEE PLACE #1 HAMILTON ON 4.50',
    'Oct. 5 Oct. 7 COFFEE PLACE #1 HAMILTON ON 4.50',
    'Oct. 6 Oct. 7 NEW YORK FRIES TORONTO ON 12.00',
    'Oct. 7 Oct. 8 POSTMATES 20.00',
    'Oct. 8 Oct. 9 TRANSIT FARE 3.30',
    'Oct. 9 Oct. 10 BALANCE YOGA STUDIO 25.00',
    'Oct. 10 Oct. 11 WEB SHOP US 23.45 USD @ 1.381236 32.39',
    'Oct. 11 Oct. 12 PAYMENT RECEIVED - THANK YOU 500.00 CR',
    'Subtotal for MR ALEX MORGAN 101.69',
    'Card number: XXXX XXXX XXXX 5678 MS SAM LEE',
    'Oct. 12 Oct. 13 SHELL C12345 TORONTO ON 96.61',
    'Oct. 14 Oct. 15 STORE RETURN 10.00 CR',
    'Subtotal for MS SAM LEE 86.61',
  );
  const parsed = parseStatementText(TEXT, [], profile);
  const names = parsed.transactions.map((t) => t.description);

  it('keeps stores whose names start like a heading', () => {
    expect(names).toEqual(expect.arrayContaining([
      'NEW YORK FRIES TORONTO ON', 'POSTMATES', 'TRANSIT FARE', 'BALANCE YOGA STUDIO',
    ]));
    expect(names.some((n) => /TRANS DATE|Subtotal/i.test(n))).toBe(false);
  });

  it('keeps two identical purchases on the same day', () => {
    expect(names.filter((n) => n.startsWith('COFFEE PLACE'))).toHaveLength(2);
  });

  it('takes the Canadian amount of a foreign purchase', () => {
    const fx = parsed.transactions.find((t) => t.description.startsWith('WEB SHOP'));
    expect(fx).toMatchObject({ description: 'WEB SHOP US', amount: 32.39 });
  });

  it('reads BMO’s foreign purchases, where the foreign amount comes first', () => {
    const text = lines(
      'Statement date Feb. 3, 2026 Statement period Jan. 4, 2026 - Feb. 3, 2026',
      'Jan. 20 Jan. 21 MXN 250@0.077123456 TACO STAND CANCUN 19.28',
      'Jan. 21 Jan. 22 USD 23.45@1.381236 WEB SHOP 32.39',
    );
    expect(parseStatementText(text, []).transactions.map((t) => [t.description, t.amount])).toEqual([
      ['WEB SHOP', 32.39],
      ['TACO STAND CANCUN', 19.28],
    ]);
  });

  it('keeps payments, as credits', () => {
    expect(parsed.transactions.find((t) => t.description.startsWith('PAYMENT'))).toMatchObject({ isCredit: true, category: 'Payment' });
  });

  it('adds up to the statement’s own totals', () => {
    expect(parsed.totals).toEqual({ purchases: 198.3, credits: 510 });
    expect(checkTotals(parsed).ok).toBe(true);
    const coffee = parsed.transactions.findIndex((t) => t.description.startsWith('COFFEE PLACE'));
    const missing = { ...parsed, transactions: parsed.transactions.filter((_, i) => i !== coffee) };
    expect(checkTotals(missing)).toMatchObject({ ok: false, purchases: { statement: 198.3, found: 193.8 } });
  });

  it('reads whose card each ending is', () => {
    expect(parsed.cardEndings).toEqual({ '1234': 'Alex Morgan', '5678': 'Sam Lee' });
  });
});

describe('other banks’ layouts', () => {
  const TEXT = lines(
    'Statement Date June 30, 2026 statement period June 1, 2026 to June 30, 2026',
    'Previous balance $300.00 Payments $300.00 Other credits 15.00 Total credits - $315.00 Purchases 140.00 Interest 0.00 Total charges + $140.00',
    'Your payments Trans date Post date Description Amount($)',
    'Jun 2 Jun 3 PRE-AUTHORIZED PAYMENT - THANK YOU 300.00 Total payments $300.00',
    'Your new charges and credits Trans date Post date Description Amount($)',
    'Jun 4 Jun 5 OUTDOOR STORE VANCOUVER BC 140.00',
    'Jun 9 Jun 10 OUTDOOR STORE VANCOUVER BC -15.00',
  );
  const parsed = parseStatementText(TEXT, []);

  it('reads a minus sign in front as a credit, and a payment under its own heading as a credit', () => {
    expect(parsed.transactions.map((t) => [t.amount, t.isCredit])).toEqual(expect.arrayContaining([
      [140, false], [15, true], [300, true],
    ]));
  });

  it('checks against “Purchases” and “Total credits”', () => {
    expect(checkTotals(parsed)).toMatchObject({ ok: true, purchases: { statement: 140, found: 140 }, credits: { statement: 315, found: 315 } });
  });
});

describe('a card’s own totals wording', () => {
  it('uses the labels learned for the card', () => {
    const profile: CardProfile = {
      cardLabel: 'Other card', bankName: 'Some Bank', cardholders: ['Alex Morgan'], cardholderPatterns: [],
      hasSections: false, useTwoDateFormat: true, creditIndicator: '-',
      totalsLabels: { purchases: 'New spending this month', credits: 'Money back' },
    };
    const text = lines(
      'Statement date Nov. 3, 2026 Statement period Oct. 4, 2026 - Nov. 3, 2026',
      'New spending this month $60.00 Money back $5.00',
      'Oct. 5 Oct. 6 SHOP ONE 60.00',
      'Oct. 7 Oct. 8 SHOP ONE -5.00',
    );
    const parsed = parseStatementText(text, [], profile);
    expect(parsed.totals).toEqual({ purchases: 60, credits: 5 });
    expect(checkTotals(parsed).ok).toBe(true);
  });
});
