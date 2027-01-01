import { describe, expect, it } from 'vitest';
import { timelineGroups, typedRows } from './payHistory';
import { historyStartMonth, incomeInMonth, paySegments, paychequesInMonth, type IncomeChange, type Paystub } from '../../functions/src/payroll';

const stub: Paystub = {
  id: 's', frequency: 'biweekly', payDate: '2026-12-25', employer: 'Northwind', gross: 3269.23, regularGross: 3269.23,
  taxableBenefits: 0, preTax: 0, afterTax: 40, tax: 560, cpp: 0, cpp2: 0, ei: 0, net: 2669.23,
  ytd: { gross: 85_000, taxableBenefits: 0, cpp: 4230.45, cpp2: 416, ei: 1123.07 },
};
const today = '2026-12-30';

describe('the pay timeline', () => {
  it('groups by job, newest first, with typed amounts last', () => {
    const changes: IncomeChange[] = [
      { id: 'r', kind: 'raise', date: '2027-03-05', salary: 95_000 },
      { id: 'j', kind: 'job', date: '2027-06-15', employer: 'Hydro', salary: 105_000, frequency: 'semimonthly' },
    ];
    const g = timelineGroups({ paystubs: [stub], changes, amount: 4800, earlier: [{ until: '2026-07', amount: 4000 }] }, today);
    expect(g.map((x) => x.title)).toEqual(['Hydro', 'Northwind', 'Before the paystub']);
    // The old job ends the day before the new one; its heading shows today's pay, not the planned raise
    expect(g[1].to).toBe('2027-06-14');
    expect(Math.round(g[1].salary!)).toBe(85_000);
    expect(g[1].entries.map((e) => e.kind)).toContain('raise');
    expect(g[1].entries.find((e) => e.kind === 'raise')!.planned).toBe(true);
    // Typed amounts newest first, each with its months
    expect(g[2].entries.map((e) => e.detail)).toEqual(['Aug 2026 to Nov 2026', 'Up to Jul 2026']);
  });

  it('marks a job that ended, and keeps it as one group', () => {
    const g = timelineGroups({ paystubs: [stub], changes: [{ id: 'e', kind: 'ended', date: '2026-12-25', reason: 'laidOff' }] }, today);
    expect(g).toHaveLength(1);
    expect(g[0].status).toBe('Ended');
    expect(g[0].entries[0].kind).toBe('ended');
  });

  it('shows only automatic changes nothing recorded caused, and skips the partial steps', () => {
    const g = timelineGroups({ paystubs: [stub] }, today);
    const auto = g[0].entries.filter((e) => e.kind === 'auto');
    expect(auto.length).toBeGreaterThan(0);
    expect(auto.every((e) => !(e.detail ?? '').split(', ').every((r) => r.includes('almost')))).toBe(true);
    expect(auto[auto.length - 1].detail).toMatch(/new year/);
  });

  it('a person with only a typed amount has one group', () => {
    const g = timelineGroups({ amount: 3900 }, today);
    expect(g).toEqual([expect.objectContaining({ kind: 'typed', title: 'Monthly take-home' })]);
    expect(g[0].entries[0].detail).toBe('Every month');
  });

  it('leaves out typed amounts a paystub has taken over', () => {
    const sep = { ...stub, id: 'sep', payDate: '2026-09-15' };
    const h = { paystubs: [sep], amount: 11_000, earlier: [{ until: '2026-07', amount: 5200 }, { until: '2026-10', amount: 7400 }] };
    expect(typedRows(h)).toEqual([
      { from: null, until: '2026-07', amount: 5200 },
      { from: '2026-08', until: '2026-08', amount: 7400 },
    ]);
    expect(timelineGroups(h, today).at(-1)!.entries.map((e) => e.detail)).toEqual(['Aug 2026', 'Up to Jul 2026']);
  });

  it('shows typed amounts from a past job like a job, with its company and pay', () => {
    const sep = { ...stub, id: 'sep', payDate: '2026-09-15' };
    const h = {
      paystubs: [sep], amount: 5200, job: { employer: 'Acme', frequency: 'biweekly' as const, salary: 120_000 },
      earlier: [{ until: '2025-12', amount: 6000, job: { employer: 'Acme', salary: 110_000 } }, { until: '2024-12', amount: 4000 }],
    };
    const g = timelineGroups(h, today);
    const acme = g.find((x) => x.title === 'Acme')!;
    expect(acme.range).toBe('Jan 2025 to Aug 2026');
    expect(acme.frequency).toBe('biweekly');
    expect(acme.salary).toBe(120_000);
    expect(acme.entries.map((e) => e.title)).toEqual(['$5,200.00 a month', '$6,000.00 a month']);
    expect(g.at(-1)!.title).toBe('Before the paystub');
  });

  it('a past job’s paystub with a start date makes its own group, counted from that date', () => {
    const old: Paystub = { ...stub, id: 'old', employer: 'Contoso', payDate: '2026-03-13', jobStart: '2026-01-05', net: 2400 };
    const h = { paystubs: [old, stub], amount: 4000 };
    const g = timelineGroups(h, today);
    expect(g.map((x) => x.title)).toEqual(['Northwind', 'Contoso', 'Before the paystub']);
    expect(g[1].from).toBe('2026-01-05');
    expect(g[1].entries.map((e) => e.kind)).toContain('start');
    expect(historyStartMonth(h)).toBe('2026-01');
    // Cheques from the start date up to the old paystub are worked out at its pay, with CPP and EI from
    // January (not copied from it); none before the job started. The paystub's own cheque is as printed.
    const jan = paychequesInMonth(h, '2026-01');
    expect(jan.length).toBeGreaterThan(0);
    expect(jan.every((c) => c.date >= '2026-01-05' && !c.printed && c.gross === old.regularGross && c.cpp > 0 && c.ei > 0)).toBe(true);
    expect(paychequesInMonth(h, '2026-03').find((c) => c.date === old.payDate)).toEqual(expect.objectContaining({ net: 2400, printed: true }));
    expect(paychequesInMonth(h, '2026-12').some((c) => c.net === 2669.23)).toBe(true);
  });

  it('a typed past job can say when it started; nothing is counted before then', () => {
    const h = { amount: 5200, since: '2025-03-10', job: { employer: 'Contoso' } };
    const g = timelineGroups(h, today);
    expect(g[0]).toEqual(expect.objectContaining({ title: 'Contoso', from: '2025-03-10', range: 'Since Mar 2025' }));
    expect(g[0].entries.at(-1)).toEqual(expect.objectContaining({ kind: 'start', title: 'Started' }));
    expect(typedRows(h)[0].from).toBe('2025-03');
    expect(incomeInMonth(h, '2025-02')).toBe(0);
    expect(incomeInMonth(h, '2025-03')).toBe(5200);
  });

  it('keeps the role from the paystub through a raise, and a promotion changes it', () => {
    const withRole: Paystub = { ...stub, role: 'Analyst' };
    const raise = timelineGroups({ paystubs: [withRole], changes: [{ id: 'r', kind: 'raise', date: '2026-12-29', salary: 90_000 }] }, today);
    expect(raise[0].role).toBe('Analyst');
    const promo = timelineGroups({ paystubs: [withRole], changes: [{ id: 'p', kind: 'raise', date: '2026-12-29', salary: 95_000, role: 'Senior Analyst' }] }, today);
    expect(promo[0].role).toBe('Senior Analyst');
    expect(promo[0].entries.find((e) => e.kind === 'raise')!.title).toMatch(/^Promoted to Senior Analyst/);
    expect(timelineGroups({ amount: 4000, job: { employer: 'Contoso', role: 'Designer' } }, today)[0].role).toBe('Designer');
  });

  it('counts a job’s start date from that employer’s first paystub, whichever paystub it was typed on', () => {
    const sep: Paystub = { ...stub, id: 'sep', payDate: '2026-09-11', net: 2100 };
    const dec: Paystub = { ...stub, jobStart: '2026-07-06' };
    const h = { paystubs: [sep, dec] };
    expect(paySegments(h).map((x) => [x.stub?.id, x.start])).toEqual([['sep', '2026-07-06'], [stub.id, '2026-12-25']]);
    const july = paychequesInMonth(h, '2026-07');
    expect(july.length).toBeGreaterThan(0);
    expect(july.every((c) => c.date >= '2026-07-06' && c.gross === sep.regularGross && !c.printed)).toBe(true);
    const g = timelineGroups(h, today);
    expect(g[0].from).toBe('2026-07-06');
    expect(g[0].entries.find((e) => e.kind === 'start')!.detail).toContain('Sep 11, 2026');
  });
});
