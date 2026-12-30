import { describe, expect, it } from 'vitest';
import type { ReadPaystubResult } from '../../functions/src/paystubReader';
import { checkStub, formFromRead, stubFromForm } from './paystub';

/** A made-up paystub as Claude reads it: $90,000 a year every two weeks, the 14th cheque of 2026, with some overtime */
const read: ReadPaystubResult = {
  isPaystub: true,
  employer: 'Example Co',
  jobTitle: 'Analyst',
  payDate: '2026-07-03',
  periodStart: '2026-06-14',
  periodEnd: '2026-06-27',
  earnings: [
    { label: 'Salary', current: 3461.54, ytd: 48461.56, kind: 'cash', regular: true },
    { label: 'Overtime', current: 200, ytd: 600, kind: 'cash', regular: false },
    { label: 'Group Life', current: 5, ytd: 70, kind: 'taxableBenefit', regular: true },
  ],
  deductions: [
    { label: 'Federal Tax', current: 450, ytd: 6300, kind: 'incomeTax' },
    { label: 'Ontario Tax', current: 260, ytd: 3640, kind: 'incomeTax' },
    { label: 'CPP', current: 210, ytd: 2900, kind: 'cpp' },
    { label: 'EI', current: 59.68, ytd: 800, kind: 'ei' },
    { label: 'Dental', current: 20, ytd: 280, kind: 'afterTax' },
    { label: 'Pension', current: 100, ytd: 1400, kind: 'beforeTax' },
  ],
  grossCurrent: 3661.54,
  grossYtd: 49061.56,
  netCurrent: 2561.86,
};

describe('reading a paystub', () => {
  it('adds up the lines, and keeps regular pay apart from overtime', () => {
    const f = formFromRead(read);
    expect(f.gross).toBe('3661.54');
    expect(f.regularGross).toBe('3461.54');
    expect(f.taxableBenefits).toBe('5');
    expect(f.tax).toBe('710');
    expect(f.preTax).toBe('100');
    expect(f.afterTax).toBe('20');
    expect(f.ytdGross).toBe('49061.56');
  });

  it('splits one combined CPP line into CPP and CPP2', () => {
    // Late in the year: $4,230.45 of CPP is the most there can be, so the rest is CPP2
    const late = { ...read, payDate: '2026-11-20', deductions: [{ label: 'CPP', current: 150, ytd: 4330.45, kind: 'cpp' as const }] };
    const f = formFromRead(late);
    expect(f.ytdCpp).toBe('4230.45');
    expect(f.ytdCpp2).toBe('100');
    expect(f.cpp).toBe('50');
    expect(f.cpp2).toBe('100');
  });
});

describe('the review form', () => {
  it('turns into a paystub', () => {
    const stub = stubFromForm(formFromRead(read), 'biweekly', { id: 'a' });
    expect(typeof stub).toBe('object');
    if (typeof stub === 'string') return;
    expect(stub.regularGross).toBe(3461.54);
    expect(stub.ytd.cpp).toBe(2900);
  });

  it('says what’s missing', () => {
    expect(stubFromForm({ ...formFromRead(read), payDate: '' }, 'biweekly', { id: 'a' })).toBe('Add the pay date.');
    expect(stubFromForm({ ...formFromRead(read), net: '0' }, 'biweekly', { id: 'a' })).toBe('Add the net pay.');
    expect(stubFromForm({ ...formFromRead(read), regularGross: '5000' }, 'biweekly', { id: 'a' })).toMatch(/more than gross/);
  });
});

describe('checking a paystub', () => {
  const stub = stubFromForm(formFromRead(read), 'biweekly', { id: 'a' });
  if (typeof stub === 'string') throw new Error(stub);

  it('notices when it doesn’t add up to the net pay', () => {
    expect(checkStub(stub)[0].ok).toBe(true);
    expect(checkStub({ ...stub, net: 2500 })[0].ok).toBe(false);
  });

  it('checks CPP and EI against the year’s rules', () => {
    const checks = checkStub(stub);
    const cpp = checks.find((c) => c.text.startsWith('CPP '))!;
    // 5.95% of ($3,666.54 − $3,500 ÷ 26) = $210.15
    expect(cpp.ok).toBe(true);
    // The wrong frequency gives a different CPP exemption per cheque
    expect(checkStub({ ...stub, frequency: 'monthly' }).find((c) => c.text.startsWith('CPP '))!.ok).toBe(false);
  });

  it('notices a pay period that doesn’t fit the frequency', () => {
    const period = { start: read.periodStart, end: read.periodEnd };
    expect(checkStub(stub, period).some((c) => c.text.includes('days long'))).toBe(false);
    expect(checkStub({ ...stub, frequency: 'weekly' }, period).some((c) => c.text.includes('days long'))).toBe(true);
  });
});
