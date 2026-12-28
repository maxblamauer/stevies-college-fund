import { describe, expect, it, vi } from 'vitest';

// The parser loads pdf.js at import time; these tests only parse text, so stub it out.
vi.mock('pdfjs-dist', () => ({ getDocument: vi.fn(), GlobalWorkerOptions: {} }));

import { parseStatementText } from './parser';
import type { CardProfile } from '../types';
import { buildStatementYearMap, statementYear, transactionYear } from './statementYear';
import { offsetStatementLabel } from './statementMonthOffset';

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

  describe('with the statement month offset setting', () => {
    // The offset decides which month and year a statement counts in, from the statement's date.
    // Purchase dates are never shifted; every purchase follows its statement.
    const parsed = parseStatementText(DEC_JAN, []);
    const stmt = { id: 's1', statementDate: parsed.statementDate };
    const yearsOf = (offset: number) => {
      const map = buildStatementYearMap([stmt], offset);
      return parsed.transactions.map((t) => transactionYear({ statementId: 's1', transDate: t.transDate }, map));
    };

    it('counts a Jan 3 statement and all its purchases in the new year with no offset', () => {
      expect(statementYear(parsed.statementDate, 0)).toBe('2027');
      expect(yearsOf(0)).toEqual(['2027', '2027']);
      expect(offsetStatementLabel(parsed.statementDate, 0)).toBe('Jan 03');
    });

    it('counts them as December spending in the old year with offset -1', () => {
      expect(statementYear(parsed.statementDate, -1)).toBe('2026');
      expect(yearsOf(-1)).toEqual(['2026', '2026']);
      expect(offsetStatementLabel(parsed.statementDate, -1)).toBe('Dec 2026');
    });

    it('keeps the real purchase dates either way', () => {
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
  });
});
