import { describe, expect, it } from 'vitest';
import { renderYearReview, wantsEmail } from './notices';
import { amountInMonth, buildYearReview, fixedInMonth, reviewAmount, storeNamer, yearToReview, type ReviewLine } from './yearReview';

const URL = 'https://example.test/app/';
const line = (month: string, group: string, description: string, amount: number): ReviewLine => ({ month, group, description, amount });

// A made-up household: three months this year, three the year before
const lines: ReviewLine[] = [
  line('2026-01', 'Groceries', 'FRESH MART #102 OTTAWA ON', 400),
  line('2026-01', 'Food & Dining', 'BLUE DOOR CAFE OTTAWA ON', 60),
  line('2026-02', 'Groceries', 'FRESH MART #311 OTTAWA ON', 500),
  line('2026-02', 'Shopping', 'AMZN Mktp CA*AB12CD', 250),
  line('2026-02', 'Shopping', 'AMZN Mktp CA*ZZ99', -50),
  line('2026-03', 'Groceries', 'FRESH MART #102 OTTAWA ON', 600),
  line('2026-03', 'Food & Dining', 'BLUE DOOR CAFE OTTAWA ON', 90),
  line('2025-10', 'Groceries', 'FRESH MART #102 OTTAWA ON', 300),
  line('2025-11', 'Groceries', 'FRESH MART #102 OTTAWA ON', 300),
  line('2025-12', 'Groceries', 'FRESH MART #102 OTTAWA ON', 300),
  line('2025-12', 'Food & Dining', 'BLUE DOOR CAFE OTTAWA ON', 225),
];

describe('year in review', () => {
  it('adds up the year, net of refunds', () => {
    const r = buildYearReview({ year: '2026', lines });
    expect(r).toMatchObject({ year: '2026', spent: 1850, purchases: 6, months: 3, average: 616.67 });
    expect(r.busiest).toEqual({ month: '2026-02', total: 700 });
    expect(r.quietest).toEqual({ month: '2026-01', total: 460 });
    expect(r.groups[0]).toEqual({ name: 'Groceries', total: 1500 });
  });

  it('names stores the way the app does, dropping the city', () => {
    const r = buildYearReview({ year: '2026', lines });
    expect(r.stores.map((s) => [s.name, s.total, s.count])).toEqual([
      ['Fresh Mart', 1500, 3],
      ['Amazon', 200, 1],
      ['Blue Door Cafe', 150, 2],
    ]);
  });

  it('compares each group by the month with the year before, leaving out small moves', () => {
    const r = buildYearReview({ year: '2026', lines });
    // Groceries: $500 a month against $300. Dining: $50 against $75. Shopping is new at $66.67.
    expect(r.changes).toEqual([
      { name: 'Groceries', perMonth: 500, before: 300 },
      { name: 'Shopping', perMonth: 66.67, before: 0 },
      { name: 'Food & Dining', perMonth: 50, before: 75 },
    ]);
  });

  it('says what was left over only when income is set', () => {
    expect(buildYearReview({ year: '2026', lines }).leftOver).toBeNull();
    const r = buildYearReview({ year: '2026', lines, incomeIn: () => 3000, fixedIn: () => 1500 });
    expect(r.leftOver).toEqual({ total: 9000 - 4500 - 1850, income: 9000 });
  });

  it('holds back the busiest month and changes for a short year', () => {
    const r = buildYearReview({ year: '2026', lines: lines.filter((l) => l.month !== '2026-03') });
    expect(r.busiest).toBeNull();
    expect(r.changes).toEqual([]);
  });
});

describe('year in review inputs', () => {
  it('counts what was paid', () => {
    expect(reviewAmount({ amount: 80, category: 'Groceries' })).toBe(80);
    expect(reviewAmount({ amount: 80, category: 'Groceries', isCredit: true })).toBe(-80);
    expect(reviewAmount({ amount: 500, category: 'Payment', isCredit: true })).toBe(0);
    expect(reviewAmount({ amount: 80, category: 'Groceries', reimbursed: true })).toBe(0);
    expect(reviewAmount({ amount: 80, category: 'Groceries', partialPayAmount: 30 })).toBe(30);
  });

  it('uses what income and bills were in each month', () => {
    const pay = { amount: 4000, earlier: [{ until: '2026-03', amount: 3500 }] };
    expect(amountInMonth(pay, '2026-02')).toBe(3500);
    expect(amountInMonth(pay, '2026-04')).toBe(4000);
    const bills = [{ amount: 100, startDate: '2026-02-15' }, { amount: 50, startDate: '2025-01-01', endDate: '2026-01-31' }];
    expect(fixedInMonth(bills, '2026-01')).toBe(50);
    expect(fixedInMonth(bills, '2026-02')).toBe(100);
  });

  it('keeps a city that is part of a short name', () => {
    const name = storeNamer(['AIR CANADA 123 TORONTO ON', 'CITY PARKING TORONTO ON', 'GAS BAR CANADA ON', 'MAPLE INN CANADA ON']);
    expect(name('AIR CANADA 0141234567', 'Travel')).toBe('Air Canada');
  });
});

describe('when the year in review goes out', () => {
  it('waits for December, and sends once', () => {
    expect(yearToReview('2026-11', undefined)).toBeNull();
    expect(yearToReview('2026-12', undefined)).toBe('2026');
    expect(yearToReview('2027-01', undefined)).toBe('2026');
    expect(yearToReview('2027-01', '2026')).toBeNull();
    expect(yearToReview('2027-03', undefined)).toBeNull();
    expect(yearToReview(null, undefined)).toBeNull();
  });

  it('follows the monthly summary until someone chooses', () => {
    expect(wantsEmail('yearReview', {}, { summaryEmail: true })).toBe(true);
    expect(wantsEmail('yearReview', { summary: false }, { summaryEmail: true })).toBe(false);
    expect(wantsEmail('yearReview', { summary: true, yearReview: false }, {})).toBe(false);
  });
});

describe('year in review email', () => {
  it('reads cleanly', () => {
    const r = buildYearReview({ year: '2026', lines, incomeIn: () => 3000, fixedIn: () => 1500 });
    const mail = renderYearReview(r, URL);
    expect(mail.subject).toBe('Your 2026 in review');
    expect(mail.text).toContain('$1,850.00 on the cards · 6 purchases over 3 months');
    expect(mail.text).toContain('Busiest: February: $700.00');
    expect(mail.text).toContain('Left over after bills and cards: $2,650.00');
    expect(mail.text).toContain('Fresh Mart · 3 visits: $1,500.00');
    expect(mail.text).toContain('Groceries: $500.00 a month, up from $300.00');
    expect(mail.text).toContain('Shopping: New, $66.67 a month');
    expect(mail.html).toContain('Biggest changes from 2025');
    expect(mail.html).toContain('<meta charset="utf-8">');
  });

  it('escapes store names', () => {
    const r = buildYearReview({ year: '2026', lines: [line('2026-01', 'Shopping', '<B>BAD STORE', 10)] });
    expect(renderYearReview(r, URL).html).not.toContain('<B>');
  });
});
