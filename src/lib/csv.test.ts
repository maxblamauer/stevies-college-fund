import { describe, expect, it } from 'vitest';
import { csvCell, csvFileName, toCsv } from './csv';

const base = { transDate: '2026-03-04', description: 'COFFEE SHOP #12', amount: 4.5, isCredit: false, cardholder: 'Sam', category: 'Coffee', confirmed: true };

describe('csv', () => {
  it('quotes commas and quotes', () => {
    expect(csvCell('A, "B"')).toBe('"A, ""B"""');
    expect(csvCell('plain')).toBe('plain');
  });
  it('defuses formulas but keeps negative numbers', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('-cmd')).toBe("'-cmd");
    expect(csvCell('-4.50')).toBe('-4.50');
  });
  it('writes a header and one row per purchase', () => {
    const out = toCsv([base, { ...base, isCredit: true, amount: 10, confirmed: false, reimbursePending: true, tags: ['Gifts', 'Trip'], note: '=for Sam' }], () => 'Coffee Shop');
    const lines = out.trim().split('\r\n');
    expect(lines[0]).toBe('Date,Store,Original description,Amount,Category,Cardholder,Status,Confirmed,Tags,Note');
    expect(lines[1]).toBe('2026-03-04,Coffee Shop,COFFEE SHOP #12,4.50,Coffee,Sam,,Yes,,');
    expect(lines[2]).toBe('2026-03-04,Coffee Shop,COFFEE SHOP #12,-10.00,Coffee,Sam,Owed back,No,"Gifts, Trip",\'=for Sam');
  });
  it('names the file from the view', () => {
    expect(csvFileName('Dec 2026 · in progress')).toBe('spending-dec-2026-in-progress.csv');
    expect(csvFileName('')).toBe('spending.csv');
  });
});
