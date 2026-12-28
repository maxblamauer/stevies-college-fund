import { describe, expect, it } from 'vitest';
import { billingPeriodInclusiveDays, reconcileBillingPeriod } from './statementPeriod';
import { availableStatementYears, buildStatementYearMap, statementYear, transactionYear } from './statementYear';
import { offsetStatementLabel } from './statementMonthOffset';

describe('reconcileBillingPeriod', () => {
  it('leaves a normal period alone', () => {
    expect(reconcileBillingPeriod('2026-10-04', '2026-11-03')).toEqual({ periodStart: '2026-10-04', periodEnd: '2026-11-03' });
  });

  it('pulls the start back a year when the period crosses New Year', () => {
    expect(reconcileBillingPeriod('2027-12-04', '2027-01-03')).toEqual({ periodStart: '2026-12-04', periodEnd: '2027-01-03' });
  });

  it('passes through dates it cannot read', () => {
    expect(reconcileBillingPeriod('', '2026-01-03')).toEqual({ periodStart: '', periodEnd: '2026-01-03' });
  });
});

describe('billingPeriodInclusiveDays', () => {
  it('counts both ends', () => {
    expect(billingPeriodInclusiveDays('2026-10-04', '2026-11-03')).toBe(31);
    expect(billingPeriodInclusiveDays('2026-03-01', '2026-03-01')).toBe(1);
  });

  it('handles a cross-year period entered with the wrong start year', () => {
    expect(billingPeriodInclusiveDays('2027-12-04', '2027-01-03')).toBe(31);
  });

  it('is never less than 1', () => {
    expect(billingPeriodInclusiveDays('', '')).toBe(1);
  });
});

describe('statement years', () => {
  it('is the statement date year with no offset', () => {
    expect(statementYear('2026-01-03', 0)).toBe('2026');
  });

  it('moves an early-January statement into last year with offset -1', () => {
    expect(statementYear('2026-01-03', -1)).toBe('2025');
    expect(statementYear('2026-02-03', -1)).toBe('2026');
  });

  it('is empty for a missing date', () => {
    expect(statementYear('', 0)).toBe('');
  });

  it('gives a transaction its statement’s year, else its own date’s', () => {
    const years = buildStatementYearMap([{ id: 's1', statementDate: '2026-01-03' }], -1);
    expect(transactionYear({ statementId: 's1', transDate: '2026-01-02' }, years)).toBe('2025');
    expect(transactionYear({ statementId: 'manual', transDate: '2026-05-01' }, years)).toBe('2026');
    expect(transactionYear({}, years)).toBe('');
  });

  it('lists distinct years, newest first', () => {
    const stmts = ['2025-06-03', '2026-01-03', '2026-02-03', '2024-12-03'].map((statementDate) => ({ statementDate }));
    expect(availableStatementYears(stmts, 0)).toEqual(['2026', '2025', '2024']);
    expect(availableStatementYears(stmts, -1)).toEqual(['2026', '2025', '2024']);
    expect(availableStatementYears([{ statementDate: '2026-01-03' }], -1)).toEqual(['2025']);
  });
});

describe('statement labels', () => {
  it('shows the statement day with no offset, the spending month with one', () => {
    expect(offsetStatementLabel('2026-04-03', 0)).toBe('Apr 03');
    expect(offsetStatementLabel('2026-04-03', -1)).toBe('Mar 2026');
    expect(offsetStatementLabel('2026-01-03', -1)).toBe('Dec 2025');
  });
});
