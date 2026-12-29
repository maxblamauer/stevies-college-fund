import { describe, expect, it } from 'vitest';
import { merchantNamer, type ViewTxn } from './data';

const txn = (description: string): ViewTxn => ({ statementId: 's', transDate: '2026-10-01', amount: 1, category: 'Other', cardholder: 'A', description });

describe('merchantNamer', () => {
  const lines = [
    'NO FRILLS #3121 HAMILTON ON',
    'SQ *BLUE DOOR CAFE HAMILTON ON',
    'COSTCO WHOLESALE #1234 OTTAWA ON',
    'MXN 250@0.077123456 TACO STAND CANCUN',
    'NEW YORK FRIES HAMILTON ON',
  ];
  const nameOf = merchantNamer(lines.map(txn));

  it('drops store numbers, payment prefixes, cities and provinces', () => {
    expect(nameOf(lines[0], '')).toBe('No Frills');
    expect(nameOf(lines[1], '')).toBe('Blue Door Cafe');
    expect(nameOf(lines[2], '')).toBe('Costco');
    expect(nameOf(lines[4], '')).toBe('New York Fries');
  });

  it('drops the foreign amount BMO puts in front', () => {
    expect(nameOf(lines[3], '')).toBe('Taco Stand Cancun');
  });

  it('falls back when there is no description', () => {
    expect(nameOf('', 'Groceries')).toBe('Groceries');
  });
});
