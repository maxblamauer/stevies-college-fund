import { describe, expect, it } from 'vitest';
import { scrubText, tidyPaystub, type ReadPaystubResult } from './paystubReader';

describe('text copied off a paystub', () => {
  it('never keeps anything shaped like a SIN', () => {
    expect(scrubText('Example Co SIN 123 456 789')).toBe('Example Co SIN');
    expect(scrubText('123-456-789 Salary')).toBe('Salary');
    expect(scrubText('Ref 123456789')).toBe('Ref');
  });

  it('keeps ordinary labels and amounts', () => {
    expect(scrubText('Federal Tax')).toBe('Federal Tax');
    expect(scrubText('RRSP 2026')).toBe('RRSP 2026');
  });

  it('is applied to the employer and every line', () => {
    const r: ReadPaystubResult = {
      isPaystub: true, employer: 'Example Co 987 654 321', jobTitle: 'Analyst', payDate: '2026-07-03', periodStart: '', periodEnd: '',
      earnings: [{ label: 'Salary 111-222-333', current: 100, ytd: 100, kind: 'cash', regular: true }],
      deductions: [{ label: '444555666', current: 5, ytd: 5, kind: 'afterTax' }],
      grossCurrent: 100, grossYtd: 100, netCurrent: 95,
    };
    const t = tidyPaystub(r);
    expect(t.employer).toBe('Example Co');
    expect(t.earnings[0].label).toBe('Salary');
    // A line that was only a number is dropped
    expect(t.deductions).toHaveLength(0);
  });
});
