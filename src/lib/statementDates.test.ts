import { describe, expect, it } from 'vitest';
import { billingPeriodInclusiveDays, reconcileBillingPeriod } from './statementPeriod';
import {
  availableStatementYears, buildStatementYearMap, monthAxisLabel, monthFullLabel, monthLabel,
  asMonthBasis, spendingMonth, spendingYear, statementDropdownLabel, transactionYear,
} from './spendingMonth';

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

describe('spending month', () => {
  it('is the month holding most of the billing period', () => {
    // Dec 4 – Jan 3: 28 days in December, 3 in January
    expect(spendingMonth({ statementDate: '2026-01-03', periodStart: '2025-12-04', periodEnd: '2026-01-03' })).toBe('2025-12');
    // Nov 21 – Dec 20: 10 days in November, 20 in December
    expect(spendingMonth({ statementDate: '2025-12-20', periodStart: '2025-11-21', periodEnd: '2025-12-20' })).toBe('2025-12');
    // A calendar-month cycle is that month
    expect(spendingMonth({ statementDate: '2026-03-31', periodStart: '2026-03-01', periodEnd: '2026-03-31' })).toBe('2026-03');
  });

  it('copes with a cross-year period saved with the wrong start year', () => {
    expect(spendingMonth({ statementDate: '2026-01-03', periodStart: '2026-12-04', periodEnd: '2026-01-03' })).toBe('2025-12');
  });

  it('picks the earlier month on a tie', () => {
    // Nov 16 – Dec 15: 15 days each
    expect(spendingMonth({ statementDate: '2025-12-15', periodStart: '2025-11-16', periodEnd: '2025-12-15' })).toBe('2025-11');
  });

  it('falls back to the statement date without a usable period', () => {
    expect(spendingMonth({ statementDate: '2026-04-03' })).toBe('2026-04');
    expect(spendingMonth({ statementDate: '2026-04-03', periodStart: '', periodEnd: '' })).toBe('2026-04');
    expect(spendingMonth({ statementDate: '2026-04-03', periodStart: 'junk', periodEnd: '2026-04-03' })).toBe('2026-04');
    // A "period" of a year is a parsing mistake
    expect(spendingMonth({ statementDate: '2026-04-03', periodStart: '2025-04-04', periodEnd: '2026-04-03' })).toBe('2026-04');
    expect(spendingMonth({ statementDate: '' })).toBe('');
  });
});

describe('grouping by the month paid', () => {
  const decStmt = { id: 's1', statementDate: '2026-01-03', periodStart: '2025-12-04', periodEnd: '2026-01-03' };

  it('counts a statement in the month after it was spent', () => {
    expect(spendingMonth(decStmt, 'paid')).toBe('2026-01');
    expect(spendingMonth({ statementDate: '2026-06-03', periodStart: '2026-05-04', periodEnd: '2026-06-03' }, 'paid')).toBe('2026-06');
    expect(spendingMonth({ statementDate: '' }, 'paid')).toBe('');
  });

  it('moves the year with it', () => {
    expect(spendingYear(decStmt, 'paid')).toBe('2026');
    expect(buildStatementYearMap([decStmt], 'paid').get('s1')).toBe('2026');
    expect(availableStatementYears([decStmt], 'paid')).toEqual(['2026']);
    expect(spendingYear({ statementDate: '2025-12-20', periodStart: '2025-11-21', periodEnd: '2025-12-20' }, 'paid')).toBe('2026');
  });

  it('labels the picker with the month paid', () => {
    expect(statementDropdownLabel(decStmt, 'paid')).toBe('Jan 2026 · Dec 4–Jan 3');
  });

  it('treats anything but "paid" as the month spent', () => {
    expect(asMonthBasis('paid')).toBe('paid');
    expect(asMonthBasis(undefined)).toBe('spent');
    expect(asMonthBasis('junk')).toBe('spent');
  });
});

describe('statement years', () => {
  const decStmt = { id: 's1', statementDate: '2026-01-03', periodStart: '2025-12-04', periodEnd: '2026-01-03' };

  it('is the spending month’s year', () => {
    expect(spendingYear(decStmt)).toBe('2025');
    expect(spendingYear({ statementDate: '2026-02-03', periodStart: '2026-01-04', periodEnd: '2026-02-03' })).toBe('2026');
    expect(spendingYear({ statementDate: '' })).toBe('');
  });

  it('gives a transaction its statement’s year, else its own date’s', () => {
    const years = buildStatementYearMap([decStmt]);
    expect(transactionYear({ statementId: 's1', transDate: '2026-01-02' }, years)).toBe('2025');
    expect(transactionYear({ statementId: 'missing', transDate: '2024-06-01' }, years)).toBe('2024');
    expect(transactionYear({}, years)).toBe('');
  });

  it('lists distinct years, newest first', () => {
    expect(availableStatementYears([
      { statementDate: '2024-05-01' },
      decStmt,
      { statementDate: '2026-03-03', periodStart: '2026-02-04', periodEnd: '2026-03-03' },
      { statementDate: '2025-06-01' },
    ])).toEqual(['2026', '2025', '2024']);
  });
});

describe('month labels', () => {
  it('formats a spending month', () => {
    expect(monthLabel('2025-12')).toBe('Dec 2025');
    expect(monthAxisLabel('2025-12')).toBe("Dec '25");
    expect(monthFullLabel('2025-12')).toBe('December 2025');
  });

  it('labels a statement in the picker by month and billing period', () => {
    expect(statementDropdownLabel({ statementDate: '2026-01-03', periodStart: '2025-12-04', periodEnd: '2026-01-03' }))
      .toBe('Dec 2025 · Dec 4–Jan 3');
    expect(statementDropdownLabel({ statementDate: '2026-01-03' })).toBe('Jan 2026');
    expect(statementDropdownLabel({ statementDate: '2026-01-03', periodStart: '2025-12-04', periodEnd: '2026-01-03', status: 'in-progress' }))
      .toBe('Dec 2025 · in progress');
  });
});
