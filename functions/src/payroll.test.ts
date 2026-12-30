import { describe, expect, it } from 'vitest';
import {
  PAY_PERIODS, contributions, eiWeeklyEstimate, historyStartMonth, incomeInMonth, incomeTax, lumpSumTax, maxCpp, maxCpp2,
  maxEi, payChanges, payDatesInYear, payrollYear, paychequesInMonth, paychequesInYear, readChanges, readPaystubs,
  type IncomeChange, type Paystub,
} from './payroll';

const sum = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100;

/**
 * A made-up $90,000 salary paid every two weeks, as its paystub for `payDate` would print it: worked
 * out with the same rules from the start of 2026, so the year-to-date totals are consistent.
 */
function salaryStub(payDate: string, salary = 90_000, extraTax = 0): Paystub {
  const y = payrollYear(2026);
  const gross = Math.round((salary / 26) * 100) / 100;
  const dates = payDatesInYear('biweekly', payDate, 2026).filter((d) => d <= payDate);
  let ytd = { pensionable: 0, cpp: 0, cpp2: 0, ei: 0 };
  let last = { cpp: 0, cpp2: 0, ei: 0, tax: 0 };
  for (let i = 0; i < dates.length; i++) {
    const c = contributions(y, 26, gross, 0, ytd);
    const tax = incomeTax(y, 26, { gross, taxableBenefits: 0, preTax: 0, ...c }) + extraTax;
    last = { ...c, tax };
    ytd = { pensionable: ytd.pensionable + gross, cpp: ytd.cpp + c.cpp, cpp2: ytd.cpp2 + c.cpp2, ei: ytd.ei + c.ei };
  }
  const afterTax = 40;
  return {
    id: payDate, frequency: 'biweekly', payDate, gross, regularGross: gross, taxableBenefits: 0, preTax: 0, afterTax,
    ...last,
    net: Math.round((gross - last.tax - last.cpp - last.cpp2 - last.ei - afterTax) * 100) / 100,
    ytd: { gross: ytd.pensionable, taxableBenefits: 0, cpp: ytd.cpp, cpp2: ytd.cpp2, ei: ytd.ei },
  };
}

describe('the year’s maximums', () => {
  it('match what the CRA publishes', () => {
    expect(maxCpp(payrollYear(2026))).toBe(4230.45);
    expect(maxCpp2(payrollYear(2026))).toBe(416);
    expect(maxEi(payrollYear(2026))).toBe(1123.07);
    expect(maxCpp(payrollYear(2027))).toBe(4209);
    expect(maxCpp2(payrollYear(2027))).toBe(428);
    expect(maxEi(payrollYear(2027))).toBe(1161.12);
  });

  it('use the nearest year when a year’s rates aren’t in yet', () => {
    expect(payrollYear(2031)).toBe(payrollYear(2027));
    expect(payrollYear(2020)).toBe(payrollYear(2026));
  });
});

describe('pay dates', () => {
  it('every two weeks carries on from the paystub, into the next year', () => {
    const d = payDatesInYear('biweekly', '2026-12-18', 2027);
    expect(d[0]).toBe('2027-01-01');
    expect(d[1]).toBe('2027-01-15');
    // 2027 starts and ends on a pay Friday, so it has 27 paycheques
    expect(d).toHaveLength(27);
    expect(d.at(-1)).toBe('2027-12-31');
  });

  it('every week and every two weeks go back to January too', () => {
    expect(payDatesInYear('weekly', '2026-06-05', 2026)[0]).toBe('2026-01-02');
    expect(payDatesInYear('biweekly', '2026-06-05', 2026)[0]).toBe('2026-01-02');
  });

  it('twice a month is the 15th and the last day', () => {
    const d = payDatesInYear('semimonthly', '2026-03-31', 2026);
    expect(d).toHaveLength(24);
    expect(d.slice(2, 4)).toEqual(['2026-02-15', '2026-02-28']);
  });

  it('once a month keeps the day, or the month’s last day', () => {
    expect(payDatesInYear('monthly', '2026-01-25', 2026)[1]).toBe('2026-02-25');
    expect(payDatesInYear('monthly', '2026-01-31', 2026)[1]).toBe('2026-02-28');
  });
});

describe('income tax', () => {
  it('is about what Ontario payroll withholds on $90,000', () => {
    const y = payrollYear(2026);
    const gross = 90_000 / 26;
    const c = contributions(y, 26, gross, 0, { pensionable: 0, cpp: 0, cpp2: 0, ei: 0 });
    const tax = incomeTax(y, 26, { gross, taxableBenefits: 0, preTax: 0, ...c });
    // Federal about $11,300 and Ontario (with the $750 health premium) about $5,800 a year
    expect(tax).toBeGreaterThan(630);
    expect(tax).toBeLessThan(690);
  });

  it('keeps the full CPP and EI credits once the year’s maximum is paid', () => {
    const y = payrollYear(2026);
    const late = { gross: 8500, taxableBenefits: 120, preTax: 0, cpp: 0, cpp2: 0, ei: 0 };
    const withCredits = incomeTax(y, 24, { ...late, maxed: { cpp: true, ei: true } });
    // About $42 a cheque at this pay: 14% federal and 5.05% Ontario (plus Ontario's 56% surtax on it) on $3,519.50 base CPP
    // plus $1,123.07 EI, over 24 cheques
    expect(incomeTax(y, 24, late) - withCredits).toBeCloseTo((0.14 + 0.0505 * 1.56) * (3519.5 + 1123.07) / 24, 1);
  });

  it('is less when a pension comes off before tax', () => {
    const y = payrollYear(2026);
    const c = { gross: 3000, taxableBenefits: 0, cpp: 170, cpp2: 0, ei: 49 };
    expect(incomeTax(y, 26, { ...c, preTax: 200 })).toBeLessThan(incomeTax(y, 26, { ...c, preTax: 0 }));
  });
});

describe('paycheques from one paystub', () => {
  const stub = salaryStub('2026-07-03');

  it('take off exactly the year’s maximum CPP, CPP2 and EI, then stop', () => {
    const year = paychequesInYear({ paystubs: [stub] }, 2026);
    // From the paystub's month on
    expect(year[0].date).toBe('2026-07-03');
    const after = year.filter((c) => !c.printed);
    expect(sum([stub.ytd.cpp, ...after.map((c) => c.cpp)])).toBe(4230.45);
    expect(sum([stub.ytd.cpp2, ...after.map((c) => c.cpp2)])).toBe(416);
    expect(sum([stub.ytd.ei, ...after.map((c) => c.ei)])).toBe(1123.07);
    expect(year.at(-1)!.cpp).toBe(0);
    expect(year.at(-1)!.ei).toBe(0);
  });

  it('take home more late in the year, and less again in January', () => {
    const late = paychequesInYear({ paystubs: [stub] }, 2026).at(-1)!;
    const jan = paychequesInYear({ paystubs: [stub] }, 2027)[0];
    expect(late.net).toBeGreaterThan(stub.net + 150);
    expect(jan.net).toBeLessThan(late.net - 150);
    expect(jan.cpp).toBeGreaterThan(0);
  });

  it('say why take-home pay changes', () => {
    const changes = payChanges([...paychequesInYear({ paystubs: [stub] }, 2026), ...paychequesInYear({ paystubs: [stub] }, 2027)]);
    const reasons = changes.flatMap((c) => c.reasons);
    expect(reasons).toContain('EI maxed out');
    expect(reasons).toContain('CPP2 starts');
    expect(reasons).toContain('CPP and EI start again for the new year');
  });

  it('keep the extra tax the paystub withheld', () => {
    const extra = salaryStub('2026-07-03', 90_000, 25);
    const plain = paychequesInYear({ paystubs: [stub] }, 2026)[3];
    const withExtra = paychequesInYear({ paystubs: [extra] }, 2026)[3];
    expect(Math.round((withExtra.tax - plain.tax) * 100) / 100).toBe(25);
  });

  it('use each paystub from its own pay date, as after a raise', () => {
    const raise = salaryStub('2026-10-09', 100_000);
    const year = paychequesInYear({ paystubs: [raise, stub] }, 2026);
    expect(year.filter((c) => c.date < '2026-10-09').every((c) => c.sourceId === stub.id)).toBe(true);
    expect(year.filter((c) => c.date >= '2026-10-09').every((c) => c.sourceId === raise.id)).toBe(true);
  });
});

describe('income in a month', () => {
  const stub = salaryStub('2026-07-03');
  const source = { amount: 5000, paystubs: [stub] };

  it('is the typed-in amount before the paystubs', () => {
    expect(incomeInMonth(source, '2026-06')).toBe(5000);
    expect(incomeInMonth({ ...source, earlier: [{ until: '2026-03', amount: 4000 }] }, '2026-02')).toBe(4000);
  });

  it('adds up the month’s paycheques after, with three in some months', () => {
    expect(paychequesInMonth({ paystubs: [stub] }, '2026-07')).toHaveLength(3); // Jul 3, 17, 31
    expect(incomeInMonth(source, '2026-07')).toBe(sum(paychequesInMonth({ paystubs: [stub] }, '2026-07').map((c) => c.net)));
    expect(paychequesInMonth({ paystubs: [stub] }, '2026-08')).toHaveLength(2);
  });

  it('is the typed-in amount when there are no paystubs', () => {
    expect(incomeInMonth({ amount: 4800 }, '2027-03')).toBe(4800);
  });
});

describe('paystubs from Firestore', () => {
  it('keeps well-formed ones and fills in missing amounts', () => {
    const read = readPaystubs([{ id: 'a', frequency: 'biweekly', payDate: '2026-07-03', net: 2400, gross: 3000 }, { id: 'b' }, null]);
    expect(read).toHaveLength(1);
    expect(read![0].regularGross).toBe(3000);
    expect(read![0].ytd.cpp).toBe(0);
    expect(PAY_PERIODS[read![0].frequency]).toBe(26);
  });
});

describe('a pay history', () => {
  const stub = salaryStub('2026-07-03');
  const before = { paystubs: [stub] };
  const months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];

  /** Each month's income, before and after adding a change */
  const compare = (change: IncomeChange) => {
    const after = { paystubs: [stub], changes: [change] };
    return months.map((m) => ({ m, was: incomeInMonth({ amount: 5000, ...before }, m), now: incomeInMonth({ amount: 5000, ...after }, m) }));
  };

  it('never changes the months before a change', () => {
    const changes: IncomeChange[] = [
      { id: 'r', kind: 'raise', date: '2026-10-09', salary: 100_000 },
      { id: 'j', kind: 'job', date: '2026-10-09', salary: 70_000, frequency: 'semimonthly' },
      { id: 'e', kind: 'ended', date: '2026-10-02', reason: 'laidOff', severance: 8000, ei: { start: '2026-10-30', weeks: 20, weekly: 700 } },
    ];
    for (const change of changes) {
      for (const { m, was, now } of compare(change)) if (m < '2026-10') expect(now).toBe(was);
    }
  });

  it('a raise pays more from its date, and keeps counting CPP and EI at the same employer', () => {
    const h = { paystubs: [stub], changes: [{ id: 'r', kind: 'raise' as const, date: '2026-10-09', salary: 100_000 }] };
    const year = paychequesInYear(h, 2026);
    const raised = year.filter((c) => c.date >= '2026-10-09');
    expect(raised.every((c) => c.gross === Math.round((100_000 / 26) * 100) / 100)).toBe(true);
    expect(raised[0].sourceId).toBe('r');
    expect(sum([stub.ytd.cpp, ...year.filter((c) => !c.printed).map((c) => c.cpp)])).toBe(4230.45);
    expect(payChanges(year).some((c) => c.reasons.includes('raise'))).toBe(true);
  });

  it('a new job starts CPP and EI again from zero, even late in the year', () => {
    const h = { paystubs: [stub], changes: [{ id: 'j', kind: 'job' as const, date: '2026-11-06', employer: 'New Co', salary: 90_000, frequency: 'biweekly' as const }] };
    const year = paychequesInYear(h, 2026);
    const oldJob = year.filter((c) => c.date < '2026-11-06');
    const newJob = year.filter((c) => c.date >= '2026-11-06');
    // The old job had stopped taking EI by now; the new one takes it again
    expect(oldJob.at(-1)!.ei).toBe(0);
    expect(newJob[0].ei).toBeGreaterThan(0);
    expect(newJob[0].cpp).toBeGreaterThan(0);
    expect(newJob[0].net).toBeLessThan(oldJob.at(-1)!.net);
  });

  it('after a layoff: no more paycheques, severance with the last one, then EI every two weeks', () => {
    const h = { paystubs: [stub], changes: [{ id: 'e', kind: 'ended' as const, date: '2026-08-28', reason: 'laidOff' as const, severance: 10_000, ei: { start: '2026-09-25', weeks: 9, weekly: 700 } }] };
    const year = paychequesInYear(h, 2026);
    expect(year.filter((c) => c.kind === 'pay' && c.date > '2026-08-28')).toHaveLength(0);
    const sev = year.find((c) => c.kind === 'severance')!;
    expect(sev.date).toBe('2026-08-28');
    expect(sev.net).toBe(10_000 - lumpSumTax(10_000));
    const ei = year.filter((c) => c.kind === 'ei');
    expect(ei).toHaveLength(5); // 9 weeks: four of two weeks, then one
    expect(ei.at(-1)!.gross).toBe(700);
    expect(incomeInMonth({ amount: 5000, ...h }, '2026-12')).toBe(0);
    expect(incomeInMonth({ amount: 5000, ...h }, '2026-10')).toBe(sum(ei.filter((c) => c.date.startsWith('2026-10')).map((c) => c.net)));
  });

  it('EI stops when a new job starts', () => {
    const h = {
      paystubs: [stub],
      changes: [
        { id: 'e', kind: 'ended' as const, date: '2026-08-28', ei: { start: '2026-09-11', weeks: 30, weekly: 700 } },
        { id: 'j', kind: 'job' as const, date: '2026-10-15', salary: 80_000, frequency: 'semimonthly' as const },
      ],
    };
    const year = paychequesInYear(h, 2026);
    expect(year.filter((c) => c.kind === 'ei').every((c) => c.date < '2026-10-15')).toBe(true);
    expect(year.filter((c) => c.kind === 'pay' && c.date >= '2026-10-15').map((c) => c.date).slice(0, 3)).toEqual(['2026-10-15', '2026-10-31', '2026-11-15']);
  });

  it('works without a paystub: typed-in amounts until the job’s last paycheque, then what came after', () => {
    const h = { amount: 5000, changes: [{ id: 'e', kind: 'ended' as const, date: '2026-06-12', severance: 2000 }] };
    expect(historyStartMonth(h)).toBe('2026-07');
    expect(incomeInMonth(h, '2026-06')).toBe(5000 + 2000 - lumpSumTax(2000));
    expect(incomeInMonth(h, '2026-07')).toBe(0);
    expect(incomeInMonth(h, '2026-05')).toBe(5000);
  });

  it('a new job without a paystub is worked out from its salary', () => {
    const h = { amount: 4000, changes: [{ id: 'j', kind: 'job' as const, date: '2027-02-05', salary: 75_000, frequency: 'biweekly' as const }] };
    expect(incomeInMonth(h, '2027-01')).toBe(4000);
    const feb = paychequesInMonth(h, '2027-02');
    expect(feb.map((c) => c.date)).toEqual(['2027-02-05', '2027-02-19']);
    expect(feb[0].net).toBeGreaterThan(2000);
    expect(feb[0].net).toBeLessThan(2300);
  });

  it('a raise with no job before it is left out', () => {
    const h = { amount: 4000, changes: [{ id: 'r', kind: 'raise' as const, date: '2027-02-05', salary: 99_000 }] };
    expect(historyStartMonth(h)).toBeNull();
    expect(incomeInMonth(h, '2027-03')).toBe(4000);
  });

  it('estimates EI at 55% of pay, up to the maximum', () => {
    expect(eiWeeklyEstimate(40_000, 2026)).toBe(423);
    expect(eiWeeklyEstimate(120_000, 2026)).toBe(729);
    expect(eiWeeklyEstimate(120_000, 2026, 0.33)).toBe(437);
    expect(lumpSumTax(4000)).toBe(400);
    expect(lumpSumTax(20_000)).toBe(6000);
  });

  it('reads changes back from Firestore, dropping malformed ones', () => {
    const read = readChanges([
      { id: 'a', kind: 'raise', date: '2027-01-01', salary: 90_000, extra: 'x' },
      { id: 'b', kind: 'promotion', date: '2027-01-01' },
      { id: 'c', kind: 'ended', date: 'soon' },
    ]);
    expect(read).toEqual([{ id: 'a', kind: 'raise', date: '2027-01-01', salary: 90_000 }]);
  });
});

describe('pay history edge cases', () => {
  const stub = salaryStub('2026-07-03');

  it('a paystub on the same day as a raise wins: it’s what was really paid', () => {
    const later = salaryStub('2026-10-09', 100_000);
    const h = { paystubs: [stub, later], changes: [{ id: 'r', kind: 'raise' as const, date: '2026-10-09', salary: 120_000 }] };
    const oct9 = paychequesInYear(h, 2026).find((c) => c.date === '2026-10-09')!;
    expect(oct9.sourceId).toBe(later.id);
    expect(oct9.printed).toBe(true);
  });

  it('a raise after a new job keeps the new job’s schedule and its CPP count', () => {
    const h = {
      paystubs: [stub],
      changes: [
        { id: 'j', kind: 'job' as const, date: '2026-09-15', salary: 80_000, frequency: 'semimonthly' as const },
        { id: 'r', kind: 'raise' as const, date: '2026-11-15', salary: 88_000 },
      ],
    };
    const late = paychequesInYear(h, 2026).filter((c) => c.date >= '2026-11-15');
    expect(late.map((c) => c.date)).toEqual(['2026-11-15', '2026-11-30', '2026-12-15', '2026-12-31']);
    expect(late.every((c) => c.gross === Math.round((88_000 / 24) * 100) / 100)).toBe(true);
    // CPP at the new job counts from Sep 15: about 8 cheques, nowhere near the maximum, so it never stops
    expect(late.every((c) => c.cpp > 0)).toBe(true);
  });

  it('a paystub from a new job after a layoff starts pay again and stops EI', () => {
    const newStub = { ...salaryStub('2026-11-13', 70_000), id: 'new', employer: 'Other Co' };
    const h = {
      paystubs: [stub, newStub],
      changes: [{ id: 'e', kind: 'ended' as const, date: '2026-08-28', ei: { start: '2026-09-18', weeks: 40, weekly: 650 } }],
    };
    const year = paychequesInYear(h, 2026);
    expect(year.filter((c) => c.kind === 'ei').every((c) => c.date < '2026-11-13')).toBe(true);
    expect(year.filter((c) => c.kind === 'pay' && c.date > '2026-08-28' && c.date < '2026-11-13')).toHaveLength(0);
    expect(year.find((c) => c.date === '2026-11-13')!.sourceId).toBe('new');
  });

  it('EI that runs into the next year is paid in both', () => {
    const h = { paystubs: [stub], changes: [{ id: 'e', kind: 'ended' as const, date: '2026-10-30', ei: { start: '2026-11-27', weeks: 20, weekly: 700 } }] };
    const ei2026 = paychequesInYear(h, 2026).filter((c) => c.kind === 'ei');
    const ei2027 = paychequesInYear(h, 2027).filter((c) => c.kind === 'ei');
    expect(ei2026.length + ei2027.length).toBe(10);
    expect(ei2027.length).toBeGreaterThan(0);
    expect(incomeInMonth({ amount: 0, ...h }, '2027-06')).toBe(0);
  });

  it('once a month and every week schedules work from a paystub', () => {
    const monthly: Paystub = { ...stub, id: 'm', frequency: 'monthly', payDate: '2026-06-30', regularGross: 7500, gross: 7500 };
    expect(paychequesInMonth({ paystubs: [monthly] }, '2026-09').map((c) => c.date)).toEqual(['2026-09-30']);
    const weekly: Paystub = { ...stub, id: 'w', frequency: 'weekly', payDate: '2026-07-03', regularGross: 1730, gross: 1730 };
    expect(paychequesInMonth({ paystubs: [weekly] }, '2026-07')).toHaveLength(5);
  });

  it('a whole year of steady pay adds up to the year’s take-home', () => {
    const h = { paystubs: [stub] };
    const year = paychequesInYear(h, 2027);
    const byMonth = Array.from({ length: 12 }, (_, i) => incomeInMonth({ amount: 0, ...h }, `2027-${String(i + 1).padStart(2, '0')}`));
    expect(sum(byMonth)).toBe(sum(year.map((c) => c.net)));
  });
});

describe('a maternity or parental leave', () => {
  const stub = salaryStub('2026-03-06');
  const leave: IncomeChange = {
    id: 'l', kind: 'leave', date: '2026-04-03',
    benefits: { start: '2026-05-01', maternityWeeks: 15, maternityWeekly: 700, parentalOption: 'standard', parentalWeeks: 10, parentalWeekly: 700 },
    topUp: { weekly: 300, weeks: 17 },
    returnDate: '2026-10-09',
  };
  const h = { paystubs: [stub], changes: [leave] };
  const year = paychequesInYear(h, 2026);

  it('stops pay after the last paycheque, and leaves the months before alone', () => {
    expect(year.filter((c) => c.kind === 'pay' && c.date > '2026-04-03' && c.date < '2026-10-09')).toHaveLength(0);
    const without = { paystubs: [stub] };
    for (const m of ['2026-01', '2026-02', '2026-03']) expect(incomeInMonth({ amount: 5000, ...h }, m)).toBe(incomeInMonth({ amount: 5000, ...without }, m));
  });

  it('pays maternity then parental benefits every two weeks, with tax but no CPP or EI', () => {
    const ei = year.filter((c) => c.kind === 'ei');
    expect(ei[0].date).toBe('2026-05-01');
    expect(ei.every((c) => c.cpp === 0 && c.ei === 0 && c.tax > 0 && c.date < '2026-10-09')).toBe(true);
    // 25 weeks of benefits, but they're back at work before the last ones
    expect(ei.length).toBeLessThan(13);
    expect(ei[0].gross).toBe(1400);
  });

  it('adds the employer’s top-up on the usual paydays for its weeks', () => {
    const top = year.filter((c) => c.kind === 'topUp');
    expect(top[0].date).toBe('2026-04-17');
    expect(top.every((c) => c.gross === 600 && c.date <= '2026-07-31')).toBe(true);
    expect(top).toHaveLength(8);
  });

  it('goes back to the same job and pay on the return date, still counting CPP at the same employer', () => {
    const back = year.filter((c) => c.kind === 'pay' && c.date >= '2026-10-09');
    expect(back[0].date).toBe('2026-10-09');
    expect(back[0].gross).toBe(stub.regularGross);
    expect(back[0].sourceId).toBe('l:return');
    const cppAfterStub = year.filter((c) => c.kind === 'pay' && !c.printed).map((c) => c.cpp);
    expect(sum([stub.ytd.cpp, ...cppAfterStub])).toBeLessThanOrEqual(4230.45);
  });

  it('without a return date, benefits run their full length', () => {
    const open = { paystubs: [stub], changes: [{ ...leave, id: 'l2', returnDate: undefined, topUp: undefined }] };
    const ei = paychequesInYear(open, 2026).filter((c) => c.kind === 'ei');
    expect(ei).toHaveLength(13); // 25 weeks: twelve of two weeks, then one
    expect(paychequesInYear(open, 2026).filter((c) => c.kind === 'pay' && c.date > '2026-04-03')).toHaveLength(0);
  });

  it('a new job during the leave wins over going back', () => {
    const h2 = { paystubs: [stub], changes: [leave, { id: 'j', kind: 'job' as const, date: '2026-09-04', salary: 70_000, frequency: 'biweekly' as const }] };
    const pays = paychequesInYear(h2, 2026).filter((c) => c.kind === 'pay' && c.date >= '2026-09-04');
    expect(pays.every((c) => c.sourceId === 'j')).toBe(true);
  });

  it('reads leave back from Firestore', () => {
    const read = readChanges([{ ...leave, benefits: { ...leave.benefits, maternityWeeks: 40 } }]);
    expect(read[0].benefits!.maternityWeeks).toBe(15);
    expect(read[0].topUp).toEqual({ weekly: 300, weeks: 17 });
    expect(read[0].returnDate).toBe('2026-10-09');
  });
});
