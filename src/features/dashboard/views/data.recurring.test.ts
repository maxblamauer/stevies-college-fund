import { describe, expect, it } from 'vitest';
import { findRecurring, type Period, type ViewTxn } from './data';

// Six months, one statement each: s0 = Jan … s5 = Jun
const periods: Period[] = Array.from({ length: 6 }, (_, i) => ({
  key: `2026-0${i + 1}`,
  label: '',
  longLabel: '',
  statementIds: [`s${i}`],
  start: `2026-0${i + 1}-01`,
  end: `2026-0${i + 1}-28`,
  total: 0,
  refunds: 0,
}));

const charge = (month: number, amount: number, description: string): ViewTxn => ({
  statementId: `s${month}`,
  transDate: `2026-0${month + 1}-10`,
  amount,
  category: 'Subscriptions',
  cardholder: 'A',
  description,
});

const monthly = (amounts: (number | null)[], description: string) =>
  amounts.flatMap((a, i) => (a === null ? [] : [charge(i, a, description)]));

const find = (txns: ViewTxn[]) => findRecurring(txns, periods, 5);

describe('findRecurring', () => {
  it('finds a steady monthly charge', () => {
    const [r] = find(monthly([15.99, 15.99, 15.99, 15.99, 15.99, 15.99], 'NETFLIX.COM'));
    expect(r).toMatchObject({ amount: 15.99, months: 6, status: 'steady', inFocus: true });
  });

  it('keeps a subscription whose price went up by more than 15%, and flags it', () => {
    const [r] = find(monthly([16.49, 16.49, 16.49, 18.99, 18.99, 18.99], 'NETFLIX.COM'));
    expect(r).toMatchObject({ amount: 18.99, last: 18.99, previous: 16.49, changedOn: '2026-04-10', status: 'up' });
  });

  it('flags one that stopped two months ago and lists it last', () => {
    const list = find([
      ...monthly([9.99, 9.99, 9.99, 9.99, null, null], 'SPOTIFY'),
      ...monthly([5, 5, 5, 5, 5, 5], 'ICLOUD STORAGE'),
    ]);
    expect(list.map((r) => [r.name, r.status])).toEqual([
      [expect.stringMatching(/icloud/i), 'steady'],
      [expect.stringMatching(/spotify/i), 'stopped'],
    ]);
  });

  it('flags a new one seen in each of the last two months', () => {
    expect(find(monthly([null, null, null, null, 12, 12], 'CRAVE')).map((r) => r.status)).toEqual(['new']);
  });

  it('does not call two visits to a shop in the last two months a new subscription', () => {
    // Two lunches: prices a few dollars apart
    expect(find(monthly([null, null, null, null, 24.5, 27.1], 'PIZZERIA'))).toEqual([]);
    // Same price, but 10 days apart
    expect(find([charge(4, 12, 'CAR WASH'), { ...charge(5, 12, 'CAR WASH'), transDate: '2026-05-20' }])).toEqual([]);
  });

  it('ignores a shop with varying amounts', () => {
    expect(find(monthly([52, 95, 48, 130, 61, 77], 'SAFEWAY'))).toEqual([]);
    expect(find(monthly([50, 95, 48, 50, 50, 50], 'SAFEWAY'))).toEqual([]);
  });

  it('ignores a jump of more than 50%', () => {
    expect(find(monthly([10, 10, 10, 25, 25, 25], 'GYM'))).toEqual([]);
  });

  it('ignores a merchant charged more than twice in a month', () => {
    const txns = monthly([4, 4, 4, 4, 4, 4], 'TIM HORTONS');
    txns.push(charge(2, 4, 'TIM HORTONS'), charge(2, 4, 'TIM HORTONS'));
    expect(find(txns)).toEqual([]);
  });
});
