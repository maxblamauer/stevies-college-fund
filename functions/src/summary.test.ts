import { describe, expect, it } from 'vitest';
import { buildSummary, monthToSend, renderSummary, SETTLE_MS, tidyDescription, type SummaryStatement, type SummaryTxn } from './summary';

const DAY = 86400000;
const stmt = (id: string, start: string, end: string, uploadedAt = 0): SummaryStatement => ({ id, statementDate: end, periodStart: start, periodEnd: end, uploadedAt });
const statements = [
  stmt('oct', '2026-09-04', '2026-10-03'),
  stmt('nov', '2026-10-04', '2026-11-03'),
  stmt('dec', '2026-11-04', '2026-12-03', Date.UTC(2026, 11, 4)),
];
const buy = (statementId: string, amount: number, category: string, description = 'SHOP', extra: Partial<SummaryTxn> = {}): SummaryTxn => ({
  statementId, transDate: '2026-11-10', amount, category, description, isCredit: false, ...extra,
});

describe('monthToSend', () => {
  const uploaded = Date.UTC(2026, 11, 4);

  it('waits for the newest month to settle, then sends it once', () => {
    expect(monthToSend(statements, 'spent', undefined, uploaded + DAY)).toBeNull();
    expect(monthToSend(statements, 'spent', undefined, uploaded + SETTLE_MS)).toBe('2026-11');
    expect(monthToSend(statements, 'spent', '2026-11', uploaded + 10 * DAY)).toBeNull();
    expect(monthToSend(statements, 'spent', '2026-10', uploaded + 10 * DAY)).toBe('2026-11');
  });

  it('follows the household’s month setting', () => {
    expect(monthToSend(statements, 'paid', undefined, uploaded + SETTLE_MS)).toBe('2026-12');
  });

  it('waits for the last card of the month', () => {
    const later = [...statements, stmt('dec2', '2026-11-10', '2026-12-09', uploaded + 5 * DAY)];
    expect(monthToSend(later, 'spent', undefined, uploaded + 3 * DAY)).toBeNull();
    expect(monthToSend(later, 'spent', undefined, uploaded + 7 * DAY)).toBe('2026-11');
  });

  it('sends nothing without statements', () => {
    expect(monthToSend([], 'spent', undefined, Date.now())).toBeNull();
  });
});

describe('buildSummary', () => {
  const txns: SummaryTxn[] = [
    buy('oct', 900, 'Groceries'),
    buy('nov', 1000, 'Groceries'),
    buy('nov', 300, 'Restaurants & Dining', 'PIZZA'),
    buy('dec', 1200, 'Groceries'),
    buy('dec', 250, 'Restaurants & Dining', 'SUSHI'),
    buy('dec', 50, 'Convenience Store', 'CORNER STORE'),
    buy('dec', 2000, 'Travel', 'AIR CANADA'),
    buy('dec', 1500, 'Shopping - Clothing', 'BABY STORE', { reimbursed: true }),
    buy('dec', 100, 'Health', 'PHARMACY', { partialPayAmount: 30 }),
    buy('nov', 500, 'Travel', 'HOTEL', { reimbursed: true }),
    buy('dec', 5000, 'Payment', 'PAYMENT THANK YOU', { isCredit: true }),
    buy('dec', 40, 'Shopping - Online', 'AMAZON REFUND', { isCredit: true }),
    buy('dec', 12, 'Cashback', 'CASHBACK', { isCredit: true }),
  ];
  const s = buildSummary({ month: '2026-11', statements, txns, basis: 'spent' });

  it('totals what was paid for the month’s purchases, leaving out payments', () => {
    // 1200 + 250 + 50 + 2000, plus the $30 paid of the partly reimbursed pharmacy bill
    expect(s.spent).toBe(3530);
    expect(s.purchases).toBe(5);
  });

  it('leaves reimbursed purchases out, and says how much', () => {
    expect(s.reimbursed).toBe(1500 + 70);
    expect(s.biggest.map((b) => b.description)).not.toContain('BABY STORE');
    expect(s.groups.map((g) => g.name)).not.toContain('Shopping');
  });

  it('counts refunds and cashback, not payments', () => {
    expect(s.refunds).toBe(40 + 12);
  });

  it('compares with the month before and the recent average', () => {
    expect(s.previous).toBe(1300);
    expect(s.average).toBe((1300 + 900) / 2);
  });

  it('groups categories the way the dashboard does', () => {
    expect(s.groups.map((g) => [g.name, g.total, g.previous])).toEqual([
      ['Travel', 2000, 0],
      ['Groceries', 1200, 1000],
      ['Food & Dining', 300, 300],
      ['Health', 30, 0],
    ]);
  });

  it('lists the biggest purchases', () => {
    expect(s.biggest.map((b) => b.description)).toEqual(['AIR CANADA', 'SHOP', 'SUSHI']);
  });

  it('uses the household’s own categories', () => {
    const custom = buildSummary({
      month: '2026-11', statements, basis: 'spent',
      txns: [buy('dec', 80, 'Vet'), buy('dec', 20, 'Pets')],
      customCategories: [{ name: 'Vet', parent: 'Pets' }],
    });
    expect(custom.groups).toEqual([{ name: 'Pets', total: 100, previous: 0 }]);
  });
});

describe('renderSummary', () => {
  it('writes a subject, plain text and HTML, escaping what came from statements', () => {
    const s = buildSummary({
      month: '2026-11', statements, basis: 'spent',
      txns: [buy('nov', 100, 'Groceries'), buy('dec', 150, 'Groceries', '<b>A&W</b>')],
    });
    const mail = renderSummary(s, 'https://example.com/');
    expect(mail.subject).toBe('Stevies College Fund: November 2026 spending $150.00');
    expect(mail.text).toContain('$50 more than October (50%)');
    expect(mail.html).toContain('&lt;b&gt;a&amp;w&lt;/b&gt;');
    expect(mail.html).not.toMatch(/<b>a&w/i);
  });
});

describe('tidyDescription', () => {
  it('drops reference numbers and softens capitals', () => {
    expect(tidyDescription('AIR CANADA 0141234567 WINNIPEG MB')).toBe('Air Canada Winnipeg MB');
    expect(tidyDescription('AMZN MKTP CA*AB12CD3 WWW.AMAZON.CA ON')).toBe('Amzn Mktp CA Www.amazon.ca ON');
    expect(tidyDescription('1234567')).toBe('1234567');
  });
});
