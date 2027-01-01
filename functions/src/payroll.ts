/**
 * Paycheques in Ontario, worked out from a paystub.
 *
 * A paystub shows one paycheque and the year-to-date totals. With the pay schedule, that is enough to
 * work out every later paycheque: CPP, CPP2 and EI stop once they reach the year's maximum (so take-home
 * pay goes up late in the year) and start again from zero every January. Income tax is withheld with the
 * CRA's payroll formula (T4127), set to match what the paystub actually withheld.
 *
 * Shared by the app (src/) and the emails (functions/), so it has no dependencies.
 */

export type PayFrequency = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly';

/** Paycheques a year */
export const PAY_PERIODS: Record<PayFrequency, number> = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12 };

export const FREQUENCY_LABELS: Record<PayFrequency, string> = {
  weekly: 'Every week',
  biweekly: 'Every two weeks',
  semimonthly: 'Twice a month',
  monthly: 'Once a month',
};

/**
 * What one paystub says, in the amounts the projection needs, and nothing else (no printed lines, names
 * or numbers). All amounts are for that one paycheque.
 */
export interface Paystub {
  id: string;
  frequency: PayFrequency;
  /** YYYY-MM-DD */
  payDate: string;
  employer?: string;
  /** Their job title, if the paystub shows it or they typed it in */
  role?: string;
  /** When this job started (YYYY-MM-DD), if before this cheque: pay from then is counted at this cheque's pay */
  jobStart?: string;
  /** Everything paid in cash on this cheque, before deductions */
  gross: number;
  /** The part of gross paid every cheque; later cheques are worked out from this */
  regularGross: number;
  /** Taxable benefits that aren't paid in cash (e.g. employer-paid life insurance): taxed, and count for CPP */
  taxableBenefits: number;
  /** Taken off before tax: registered pension, group RRSP, union dues */
  preTax: number;
  /** Taken off after tax: benefit premiums, parking, savings plans... */
  afterTax: number;
  /** Federal and Ontario income tax together */
  tax: number;
  cpp: number;
  cpp2: number;
  ei: number;
  /** Take-home pay, as printed */
  net: number;
  /** Year-to-date totals, including this cheque */
  ytd: { gross: number; taxableBenefits: number; cpp: number; cpp2: number; ei: number };
  uploadedBy?: string;
  /** ISO time */
  uploadedAt?: string;
}

/* ── The year's rates (CRA, Ontario). Add the next year each November when the CRA publishes it. ── */

export interface PayrollYear {
  cpp: { rate: number; baseRate: number; ympe: number; yampe: number; exemption: number; cpp2Rate: number };
  ei: { rate: number; mie: number };
  federal: { brackets: number[]; rates: number[]; bpaMax: number; bpaMin: number; cea: number };
  ontario: { brackets: number[]; rates: number[]; bpa: number; surtax: [number, number]; reduction: number };
}

const PAYROLL_YEARS: Record<number, PayrollYear> = {
  2026: {
    cpp: { rate: 0.0595, baseRate: 0.0495, ympe: 74_600, yampe: 85_000, exemption: 3_500, cpp2Rate: 0.04 },
    ei: { rate: 0.0163, mie: 68_900 },
    federal: { brackets: [58_523, 117_045, 181_440, 258_482], rates: [0.14, 0.205, 0.26, 0.29, 0.33], bpaMax: 16_452, bpaMin: 14_829, cea: 1_501 },
    ontario: { brackets: [53_891, 107_785, 150_000, 220_000], rates: [0.0505, 0.0915, 0.1116, 0.1216, 0.1316], bpa: 12_989, surtax: [5_818, 7_446], reduction: 300 },
  },
  2027: {
    cpp: { rate: 0.0575, baseRate: 0.0475, ympe: 76_700, yampe: 87_400, exemption: 3_500, cpp2Rate: 0.04 },
    ei: { rate: 0.0164, mie: 70_800 },
    federal: { brackets: [60_044, 120_088, 186_157, 265_203], rates: [0.14, 0.205, 0.26, 0.29, 0.33], bpaMax: 16_879, bpaMin: 15_214, cea: 1_540 },
    ontario: { brackets: [55_023, 110_049, 150_000, 220_000], rates: [0.0505, 0.0915, 0.1116, 0.1216, 0.1316], bpa: 13_261, surtax: [5_940, 7_603], reduction: 306 },
  },
};

/** The year's rates, or the nearest year we have (a later year is close: rates change a little each year) */
export function payrollYear(year: number): PayrollYear {
  if (PAYROLL_YEARS[year]) return PAYROLL_YEARS[year];
  const known = Object.keys(PAYROLL_YEARS).map(Number).sort((a, b) => a - b);
  const nearest = year < known[0] ? known[0] : known.filter((y) => y <= year).pop()!;
  return PAYROLL_YEARS[nearest];
}

export function hasRatesFor(year: number): boolean {
  return Boolean(PAYROLL_YEARS[year]);
}

const cents = (n: number) => Math.round(n * 100) / 100;

export function maxCpp(y: PayrollYear): number { return cents((y.cpp.ympe - y.cpp.exemption) * y.cpp.rate); }
export function maxCpp2(y: PayrollYear): number { return cents((y.cpp.yampe - y.cpp.ympe) * y.cpp.cpp2Rate); }
export function maxEi(y: PayrollYear): number { return cents(y.ei.mie * y.ei.rate); }

/* ── CPP, CPP2 and EI on one cheque ── */

export interface YearToDate { pensionable: number; cpp: number; cpp2: number; ei: number }

const ZERO_YTD: YearToDate = { pensionable: 0, cpp: 0, cpp2: 0, ei: 0 };

/** CPP, CPP2 and EI on one cheque, given what was already taken off this year at this employer */
export function contributions(y: PayrollYear, periods: number, gross: number, taxableBenefits: number, ytd: YearToDate) {
  const pensionable = gross + taxableBenefits;
  const cpp = Math.max(0, Math.min(cents(y.cpp.rate * Math.max(0, pensionable - y.cpp.exemption / periods)), maxCpp(y) - ytd.cpp));
  // CPP2: on earnings between the first and second ceilings
  const over = Math.max(0, Math.min(ytd.pensionable + pensionable, y.cpp.yampe) - Math.max(ytd.pensionable, y.cpp.ympe));
  const cpp2 = Math.max(0, Math.min(cents(over * y.cpp.cpp2Rate), maxCpp2(y) - ytd.cpp2));
  // Like payroll: EI stops when the year's maximum premium is reached
  const ei = Math.max(0, Math.min(cents(gross * y.ei.rate), maxEi(y) - ytd.ei));
  return { cpp: cents(cpp), cpp2: cents(cpp2), ei: cents(ei) };
}

/* ── Income tax on one cheque (CRA T4127, federal and Ontario, claim codes 1) ── */

function progressive(income: number, brackets: number[], rates: number[]): number {
  let tax = 0;
  let below = 0;
  for (let i = 0; i < rates.length; i++) {
    const top = i < brackets.length ? brackets[i] : Infinity;
    if (income <= below) break;
    tax += (Math.min(income, top) - below) * rates[i];
    below = top;
  }
  return tax;
}

/** Ontario Health Premium on annual taxable income */
function ontarioHealthPremium(a: number): number {
  if (a <= 20_000) return 0;
  if (a <= 36_000) return Math.min(300, 0.06 * (a - 20_000));
  if (a <= 48_000) return Math.min(450, 300 + 0.06 * (a - 36_000));
  if (a <= 72_000) return Math.min(600, 450 + 0.25 * (a - 48_000));
  if (a <= 200_000) return Math.min(750, 600 + 0.25 * (a - 72_000));
  return Math.min(900, 750 + 0.25 * (a - 200_000));
}

/**
 * Federal and Ontario tax withheld from one cheque, as payroll works it out: the cheque's taxable pay as
 * if it were paid all year, taxed, less the basic credits, divided back into one cheque.
 */
export function incomeTax(
  y: PayrollYear, periods: number,
  c: {
    gross: number; taxableBenefits: number; preTax: number; cpp: number; cpp2: number; ei: number;
    /** The year's maximum CPP or EI is already paid: the full yearly credit still applies, as payroll does */
    maxed?: { cpp: boolean; ei: boolean };
  },
): number {
  const enhancedShare = (y.cpp.rate - y.cpp.baseRate) / y.cpp.rate;
  // The enhanced part of CPP, and all of CPP2, come off taxable income; the base part is a credit
  const f5 = c.cpp * enhancedShare + c.cpp2;
  const a = Math.max(0, periods * (c.gross + c.taxableBenefits - c.preTax - f5));
  const maxBase = (y.cpp.ympe - y.cpp.exemption) * y.cpp.baseRate;
  const contributionCredits = (c.maxed?.cpp ? maxBase : Math.min(periods * c.cpp * (1 - enhancedShare), maxBase))
    + (c.maxed?.ei ? maxEi(y) : Math.min(periods * c.ei, maxEi(y)));

  const fed = y.federal;
  const low = fed.rates[0];
  const [t4, t5] = [fed.brackets[2], fed.brackets[3]];
  const bpa = a <= t4 ? fed.bpaMax : a >= t5 ? fed.bpaMin : fed.bpaMax - (fed.bpaMax - fed.bpaMin) * (a - t4) / (t5 - t4);
  const federal = Math.max(0, progressive(a, fed.brackets, fed.rates)
    - low * bpa - low * contributionCredits - Math.min(low * a, low * fed.cea));

  const on = y.ontario;
  const onLow = on.rates[0];
  const basic = Math.max(0, progressive(a, on.brackets, on.rates) - onLow * on.bpa - onLow * contributionCredits);
  const surtax = 0.2 * Math.max(0, basic - on.surtax[0]) + 0.36 * Math.max(0, basic - on.surtax[1]);
  const reduction = Math.min(basic + surtax, Math.max(0, 2 * on.reduction - (basic + surtax)));
  const ontario = Math.max(0, basic + surtax - reduction + ontarioHealthPremium(a));

  return cents((federal + ontario) / periods);
}

/* ── Pay dates ── */

const DAY = 86_400_000;
const toTime = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const toIso = (t: number) => new Date(t).toISOString().slice(0, 10);
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const iso = (year: number, month: number, day: number) =>
  `${year}-${String(month).padStart(2, '0')}-${String(Math.min(day, daysIn(year, month))).padStart(2, '0')}`;

/** Every pay date in a year, on the schedule the paystub's pay date belongs to */
export function payDatesInYear(frequency: PayFrequency, anchor: string, year: number): string[] {
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year, 11, 31);
  if (frequency === 'weekly' || frequency === 'biweekly') {
    const step = (frequency === 'weekly' ? 7 : 14) * DAY;
    const a = toTime(anchor);
    const first = a + Math.ceil((start - a) / step) * step;
    const out: string[] = [];
    for (let t = first; t <= end; t += step) out.push(toIso(t));
    return out;
  }
  const day = +anchor.slice(8, 10);
  const lastDay = day >= 28;
  const out: string[] = [];
  for (let m = 1; m <= 12; m++) {
    const last = daysIn(year, m);
    if (frequency === 'monthly') {
      out.push(iso(year, m, lastDay ? last : day));
    } else {
      // Twice a month: the 15th and the last day, or the stub's day and 15 days from it
      const days = lastDay || day === 15 ? [15, last] : day <= 15 ? [day, day + 15] : [day - 15, day];
      for (const d of days) out.push(iso(year, m, d));
    }
  }
  return out;
}

/** Where a typed-in monthly amount was earned, to show it like a job: none of it changes the amount */
export interface TypedJob { employer?: string; role?: string; frequency?: PayFrequency; salary?: number }

/* ── A person's pay history: paystubs and changes (a raise, a new job, a job that ended, a leave) ── */

/**
 * Something that changed a person's pay, from a date on. Months before it keep what was earned then;
 * removing one is for correcting a mistake.
 */
export interface IncomeChange {
  id: string;
  kind: 'raise' | 'job' | 'ended' | 'leave';
  /** raise and job: the first paycheque at the new pay. ended and leave: the last paycheque. YYYY-MM-DD */
  date: string;
  /** job: who it's with */
  employer?: string;
  /** job: the job title. raise: a new title, for a promotion (otherwise it stays) */
  role?: string;
  /** raise and job: yearly pay before deductions */
  salary?: number;
  /** job: how often it pays */
  frequency?: PayFrequency;
  /** job: taken off each cheque before tax (pension, group RRSP, union dues) */
  preTax?: number;
  /** job: taken off each cheque after tax (benefits, parking...) */
  afterTax?: number;
  /** ended: why */
  reason?: 'laidOff' | 'quit' | 'leave' | 'other';
  /** ended: severance or other lump sum, before tax, paid with the last paycheque */
  severance?: number;
  /** ended: Employment Insurance benefits, before tax */
  ei?: { start: string; weeks: number; weekly: number };
  /** leave: EI maternity benefits, then parental benefits, one after the other from the first payment */
  benefits?: LeaveBenefits;
  /** leave: what the employer adds a week (a top-up), before tax, for some weeks, on the usual paydays */
  topUp?: { weekly: number; weeks: number };
  /** leave: the first paycheque back at the same job, at the same pay, if known */
  returnDate?: string;
  createdAt?: string;
  createdBy?: string;
}

export const ENDED_REASONS: Record<NonNullable<IncomeChange['reason']>, string> = {
  laidOff: 'Laid off',
  quit: 'Left the job',
  leave: 'Leave (sick, unpaid...)',
  other: 'Job ended',
};

/** EI maternity and parental benefits for one parent */
export interface LeaveBenefits {
  /** First payment, YYYY-MM-DD */
  start: string;
  /** Birth parent only: up to 15 weeks at 55% */
  maternityWeeks: number;
  maternityWeekly: number;
  /** standard: 55%, up to 40 weeks shared (35 for one parent). extended: 33%, up to 69 weeks shared (61 for one parent) */
  parentalOption: 'standard' | 'extended';
  parentalWeeks: number;
  parentalWeekly: number;
}

/** Most weeks of parental benefits, shared between parents */
export const PARENTAL_MAX_WEEKS: Record<LeaveBenefits['parentalOption'], number> = { standard: 40, extended: 69 };
export const MATERNITY_MAX_WEEKS = 15;

export interface PayHistory {
  paystubs?: Paystub[];
  changes?: IncomeChange[];
}

/**
 * A stretch of time paid one way: from a paystub, a raise, a new job, back from leave, or nothing (after
 * a job ends, or on leave)
 */
export interface PaySegment {
  id: string;
  kind: 'stub' | 'raise' | 'job' | 'ended' | 'leave' | 'return';
  /** First day covered (inclusive) */
  start: string;
  /** First day of the next segment (exclusive) */
  end?: string;
  frequency: PayFrequency;
  /** A pay date on the schedule */
  anchor: string;
  regularGross: number;
  taxableBenefits: number;
  preTax: number;
  afterTax: number;
  /** Tax the paystub withheld beyond the formula (TD1 claims, extra tax), carried to later cheques */
  taxAdjust: number;
  /** CPP and EI count up per employer: a raise keeps counting, a new job starts again from zero */
  employer: string;
  employerName?: string;
  /** The job title: from the paystub or change, or carried on from before at the same employer */
  roleName?: string;
  stub?: Paystub;
  change?: IncomeChange;
}

export interface Paycheque {
  date: string;
  /** pay: a regular paycheque. severance: a lump sum when a job ended. ei: Employment Insurance benefits. topUp: an employer's top-up on leave */
  kind: 'pay' | 'severance' | 'ei' | 'topUp';
  gross: number;
  tax: number;
  cpp: number;
  cpp2: number;
  ei: number;
  preTax: number;
  afterTax: number;
  net: number;
  /** The paystub or change this was worked out from */
  sourceId: string;
  segment: PaySegment['kind'];
  /** This is the paystub itself (or a cheque before it, taken to be the same), not worked out */
  printed: boolean;
}

/** What the formula withholds on the stub's own cheque, less what the stub actually withheld (TD1 claims, extra tax...) */
function taxAdjustment(stub: Paystub): number {
  const y = payrollYear(+stub.payDate.slice(0, 4));
  const maxed = { cpp: stub.ytd.cpp >= maxCpp(y) - 0.01, ei: stub.ytd.ei >= maxEi(y) - 0.01 };
  return cents(stub.tax - incomeTax(y, PAY_PERIODS[stub.frequency], { ...stub, maxed }));
}

export function sortStubs(stubs: Paystub[]): Paystub[] {
  return [...stubs].sort((a, b) => a.payDate.localeCompare(b.payDate));
}

export function sortChanges(changes: IncomeChange[]): IncomeChange[] {
  return [...changes].sort((a, b) => a.date.localeCompare(b.date));
}

const nextDay = (iso: string) => toIso(toTime(iso) + DAY);
const nextMonthKey = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

/** Order on the same day: a job ending, then a raise or new job, then a paystub (which is what was really paid) */
const ORDER: Record<PaySegment['kind'], number> = { ended: 0, leave: 0, raise: 1, job: 2, return: 2, stub: 3 };
/** Stretches with no regular pay */
const NOT_PAID: PaySegment['kind'][] = ['ended', 'leave'];

/** Where a paystub's stretch starts: when its job started, if that's given and earlier, else its pay date */
function stubStart(stub: Paystub): string {
  return stub.jobStart && stub.jobStart < stub.payDate ? stub.jobStart : stub.payDate;
}

/**
 * A job's start date belongs to the job, not to the paystub it was typed on: it goes on that employer's first
 * paystub after it, and comes off the others. So pay from the start date counts at the earliest paystub's pay.
 */
function placeJobStarts(paystubs: Paystub[]): Paystub[] {
  const who = (s: Paystub) => (s.employer ?? '').trim().toLowerCase();
  const sorted = [...paystubs].sort((a, b) => a.payDate.localeCompare(b.payDate));
  const placed = new Map<string, string>();
  for (const s of sorted) {
    if (!s.jobStart || s.jobStart >= s.payDate) continue;
    // The earliest paystub from this employer on or after the start date
    const first = sorted.find((x) => who(x) === who(s) && x.payDate > s.jobStart!);
    if (first && (!placed.has(first.id) || s.jobStart < placed.get(first.id)!)) placed.set(first.id, s.jobStart);
  }
  return paystubs.map((s) => {
    const rest: Paystub = { ...s };
    delete rest.jobStart;
    const start = placed.get(s.id);
    return start ? { ...rest, jobStart: start } : rest;
  });
}

/** The person's pay history as stretches of time, oldest first. A raise with no job before it is left out. */
export function paySegments(history: PayHistory): PaySegment[] {
  type Event = { start: string; kind: PaySegment['kind']; stub?: Paystub; change?: IncomeChange };
  const changes = history.changes ?? [];
  const events: Event[] = [
    ...placeJobStarts(history.paystubs ?? []).map((stub) => ({ start: stubStart(stub), kind: 'stub' as const, stub })),
    ...changes.map((change) => ({
      start: change.kind === 'ended' || change.kind === 'leave' ? nextDay(change.date) : change.date, kind: change.kind, change,
    })),
    // Back from leave: the same job again, from the first paycheque back
    ...changes.filter((c) => c.kind === 'leave' && c.returnDate && c.returnDate > c.date)
      .map((change) => ({ start: change.returnDate!, kind: 'return' as const, change })),
  ].sort((a, b) => a.start.localeCompare(b.start) || ORDER[a.kind] - ORDER[b.kind]);

  const out: PaySegment[] = [];
  let paying = null as PaySegment | null;
  // The job someone went on leave from, to go back to
  const leftFor = new Map<string, PaySegment>();
  for (const e of events) {
    let seg: PaySegment | null = null;
    if (e.stub) {
      const s = e.stub;
      seg = {
        id: s.id, kind: 'stub', start: e.start, frequency: s.frequency, anchor: s.payDate,
        regularGross: s.regularGross, taxableBenefits: s.taxableBenefits, preTax: s.preTax, afterTax: s.afterTax,
        taxAdjust: taxAdjustment(s), employer: `stub:${(s.employer ?? '').trim().toLowerCase()}`, employerName: s.employer, stub: s,
      };
      // A paystub without a title keeps the one from before at the same employer
      seg.roleName = s.role ?? (paying && paying.employer === seg.employer ? paying.roleName : undefined);
    } else if (e.change) {
      const c = e.change;
      if (c.kind === 'raise') {
        const base: PaySegment | null = paying;
        if (!base || !c.salary) continue;
        const gross = cents(c.salary / PAY_PERIODS[base.frequency]);
        // A pension taken as a share of pay grows with it
        const preTax: number = base.regularGross > 0 ? cents(base.preTax * gross / base.regularGross) : base.preTax;
        seg = { ...base, id: c.id, kind: 'raise', start: e.start, end: undefined, regularGross: gross, preTax, stub: undefined, change: c, roleName: c.role ?? base.roleName };
      } else if (c.kind === 'job') {
        if (!c.salary || !c.frequency) continue;
        seg = {
          id: c.id, kind: 'job', start: e.start, frequency: c.frequency, anchor: c.date,
          regularGross: cents(c.salary / PAY_PERIODS[c.frequency]), taxableBenefits: 0,
          preTax: c.preTax ?? 0, afterTax: c.afterTax ?? 0, taxAdjust: 0,
          employer: `job:${c.id}`, employerName: c.employer, roleName: c.role, change: c,
        };
      } else if (e.kind === 'return') {
        // Back to the job they left, unless they've started another since
        const job = leftFor.get(c.id);
        if (!job || paying) continue;
        seg = { ...job, id: `${c.id}:return`, kind: 'return', start: e.start, end: undefined, anchor: e.start, stub: undefined, change: c };
      } else {
        if (c.kind === 'leave' && paying) leftFor.set(c.id, paying);
        seg = {
          id: c.id, kind: c.kind === 'leave' ? 'leave' : 'ended', start: e.start, frequency: paying?.frequency ?? 'biweekly',
          anchor: paying?.anchor ?? e.start, regularGross: 0, taxableBenefits: 0, preTax: 0, afterTax: 0, taxAdjust: 0,
          employer: paying?.employer ?? '', employerName: paying?.employerName, roleName: paying?.roleName, change: c,
        };
      }
    }
    if (!seg) continue;
    if (out.length) out[out.length - 1].end = seg.start;
    out.push(seg);
    paying = NOT_PAID.includes(seg.kind) ? null : seg;
  }
  return out;
}

/**
 * The first month ('YYYY-MM') worked out from the pay history; before it, the typed-in monthly amount.
 * When the history starts with a job ending, the month of its last paycheque still uses the typed amount.
 */
export function historyStartMonth(history: PayHistory): string | null {
  const first = paySegments(history)[0];
  if (!first) return null;
  return NOT_PAID.includes(first.kind) ? nextMonthKey(first.change!.date.slice(0, 7)) : first.start.slice(0, 7);
}

/** Tax withheld from a lump sum such as severance (CRA lump-sum rates outside Quebec) */
export function lumpSumTax(gross: number): number {
  return cents(gross * (gross <= 5_000 ? 0.1 : gross <= 15_000 ? 0.2 : 0.3));
}

/**
 * EI benefits a week, before tax: 55% of average weekly pay (regular, maternity and standard parental
 * benefits) or 33% (extended parental), up to the year's maximum, to the dollar
 */
export function eiWeeklyEstimate(salary: number, year: number, rate = 0.55): number {
  const y = payrollYear(year);
  return Math.round(rate * Math.min(salary, y.ei.mie) / 52);
}

/** EI paid every two weeks from a first payment: each payment covers the next two weeks of benefits */
function eiPayments(start: string, weekly: number[], stop: string | undefined, year: number, y: PayrollYear, sourceId: string, segment: PaySegment['kind']): Paycheque[] {
  const out: Paycheque[] = [];
  for (let k = 0; k * 2 < weekly.length; k++) {
    const date = toIso(toTime(start) + k * 14 * DAY);
    if (stop && date >= stop) break;
    if (!date.startsWith(`${year}-`)) continue;
    const weeks = weekly.slice(k * 2, k * 2 + 2);
    const gross = cents(weeks.reduce((a, b) => a + b, 0));
    // Service Canada withholds income tax, worked out as if every two weeks paid this much; no CPP or EI on benefits
    const asFull = gross * 2 / weeks.length;
    const tax = cents(incomeTax(y, 26, { gross: asFull, taxableBenefits: 0, preTax: 0, cpp: 0, cpp2: 0, ei: 0 }) * weeks.length / 2);
    out.push({ date, kind: 'ei', gross, tax, cpp: 0, cpp2: 0, ei: 0, preTax: 0, afterTax: 0, net: cents(gross - tax), sourceId, segment, printed: false });
  }
  return out;
}

function printedCheque(stub: Paystub, date: string): Paycheque {
  return {
    date, kind: 'pay', gross: stub.gross, tax: stub.tax, cpp: stub.cpp, cpp2: stub.cpp2, ei: stub.ei,
    preTax: stub.preTax, afterTax: stub.afterTax, net: stub.net, sourceId: stub.id, segment: 'stub', printed: true,
  };
}

const cache = new WeakMap<object, Map<number, Paycheque[]>>();

/**
 * Every payment in a year: paycheques from each stretch of the pay history, plus severance and EI after
 * a job ends. Each stretch covers its own dates only, so a later change never alters earlier months.
 * The first paystub also covers the earlier cheques in its own month. Nothing before the history starts.
 */
export function paychequesInYear(history: PayHistory, year: number): Paycheque[] {
  let byYear = cache.get(history);
  if (!byYear) { byYear = new Map(); cache.set(history, byYear); }
  const hit = byYear.get(year);
  if (hit) return hit;

  const segs = paySegments(history);
  const y = payrollYear(year);
  const out: Paycheque[] = [];

  // Regular paycheques, in date order, counting CPP and EI per employer from January
  const due: { date: string; seg: PaySegment }[] = [];
  segs.forEach((seg, i) => {
    if (NOT_PAID.includes(seg.kind)) return;
    if (seg.end && seg.end <= `${year}-01-01`) return;
    if (seg.start > `${year}-12-31`) return;
    // The first paystub also covers its month's earlier cheques, unless the job's start date says otherwise
    const from = i === 0 && seg.kind === 'stub' && !seg.stub?.jobStart ? `${seg.start.slice(0, 7)}-01` : seg.start;
    const dates = new Set(payDatesInYear(seg.frequency, seg.anchor, year));
    if (seg.stub && seg.stub.payDate.startsWith(`${year}-`)) dates.add(seg.stub.payDate);
    for (const date of dates) if (date >= from && (!seg.end || date < seg.end)) due.push({ date, seg });
  });
  due.sort((a, b) => a.date.localeCompare(b.date));

  const ytdBy = new Map<string, YearToDate>();
  for (const { date, seg } of due) {
    const stub = seg.stub;
    // The paystub's own cheque is as printed. Cheques before it are worked out like later ones, with CPP and EI
    // from January: copying the printed one would carry a late-year stub's paid-up CPP and EI back to every month.
    if (stub && date === stub.payDate) {
      out.push(printedCheque(stub, date));
      ytdBy.set(seg.employer, { pensionable: stub.ytd.gross + stub.ytd.taxableBenefits, cpp: stub.ytd.cpp, cpp2: stub.ytd.cpp2, ei: stub.ytd.ei });
      continue;
    }
    const periods = PAY_PERIODS[seg.frequency];
    const ytd = ytdBy.get(seg.employer) ?? { ...ZERO_YTD };
    const gross = seg.regularGross;
    const benefits = seg.taxableBenefits;
    const { cpp, cpp2, ei } = contributions(y, periods, gross, benefits, ytd);
    const maxed = { cpp: ytd.cpp + cpp >= maxCpp(y) - 0.01, ei: ytd.ei + ei >= maxEi(y) - 0.01 };
    const tax = Math.max(0, cents(incomeTax(y, periods, { gross, taxableBenefits: benefits, preTax: seg.preTax, cpp, cpp2, ei, maxed }) + seg.taxAdjust));
    const net = cents(gross - tax - cpp - cpp2 - ei - seg.preTax - seg.afterTax);
    out.push({ date, kind: 'pay', gross, tax, cpp, cpp2, ei, preTax: seg.preTax, afterTax: seg.afterTax, net, sourceId: seg.id, segment: seg.kind, printed: false });
    ytdBy.set(seg.employer, { pensionable: ytd.pensionable + gross + benefits, cpp: ytd.cpp + cpp, cpp2: ytd.cpp2 + cpp2, ei: ytd.ei + ei });
  }

  // After a job ends: severance with the last paycheque, then EI every two weeks until the weeks run out or work starts again.
  // On leave: EI maternity and parental benefits, and any top-up from the employer, until they're back.
  segs.forEach((seg, i) => {
    const c = seg.change;
    if (!NOT_PAID.includes(seg.kind) || !c) return;
    const stop = segs.slice(i + 1).find((s) => !NOT_PAID.includes(s.kind))?.start;
    if (c.severance && c.severance > 0 && c.date.startsWith(`${year}-`)) {
      const tax = lumpSumTax(c.severance);
      out.push({ date: c.date, kind: 'severance', gross: c.severance, tax, cpp: 0, cpp2: 0, ei: 0, preTax: 0, afterTax: 0, net: cents(c.severance - tax), sourceId: c.id, segment: seg.kind, printed: false });
    }
    if (c.ei && c.ei.weeks > 0 && c.ei.weekly > 0) {
      out.push(...eiPayments(c.ei.start, Array(Math.round(c.ei.weeks)).fill(c.ei.weekly), stop, year, y, c.id, seg.kind));
    }
    const b = c.benefits;
    if (b) {
      const weekly = [
        ...Array(Math.max(0, Math.round(b.maternityWeeks))).fill(b.maternityWeekly),
        ...Array(Math.max(0, Math.round(b.parentalWeeks))).fill(b.parentalWeekly),
      ].filter((w) => w > 0);
      out.push(...eiPayments(b.start, weekly, stop, year, y, c.id, seg.kind));
    }
    // A top-up comes through payroll on the usual paydays, taxed like pay; there's no CPP or EI on it
    if (c.topUp && c.topUp.weekly > 0 && c.topUp.weeks > 0) {
      const periods = PAY_PERIODS[seg.frequency];
      const until = toIso(toTime(c.date) + c.topUp.weeks * 7 * DAY);
      const gross = cents(c.topUp.weekly * 52 / periods);
      for (const date of payDatesInYear(seg.frequency, seg.anchor, year)) {
        if (date <= c.date || date > until || (stop && date >= stop)) continue;
        const tax = incomeTax(y, periods, { gross, taxableBenefits: 0, preTax: 0, cpp: 0, cpp2: 0, ei: 0 });
        out.push({ date, kind: 'topUp', gross, tax, cpp: 0, cpp2: 0, ei: 0, preTax: 0, afterTax: 0, net: cents(gross - tax), sourceId: c.id, segment: seg.kind, printed: false });
      }
    }
  });

  out.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
  byYear.set(year, out);
  return out;
}

/** Payments in a 'YYYY-MM' month */
export function paychequesInMonth(history: PayHistory, month: string): Paycheque[] {
  return paychequesInYear(history, +month.slice(0, 4)).filter((c) => c.date.startsWith(month));
}

/** What changes a cheque's take-home pay from the one before, in words */
export interface PayChange {
  date: string; from: number; to: number; reasons: string[];
  /** Same job and pay: the change comes from CPP, EI or the new year, not from anything recorded */
  automatic: boolean;
}

const SEGMENT_REASON: Record<PaySegment['kind'], string> = {
  stub: 'new paystub', raise: 'raise', job: 'new job', ended: 'job ended', leave: 'leave', return: 'back from leave',
};

/** Where regular take-home pay changes, and why */
export function payChanges(cheques: Paycheque[]): PayChange[] {
  const pay = cheques.filter((c) => c.kind === 'pay');
  const out: PayChange[] = [];
  for (let i = 1; i < pay.length; i++) {
    const a = pay[i - 1];
    const b = pay[i];
    if (Math.abs(b.net - a.net) < 1) continue;
    const reasons: string[] = [];
    if (b.sourceId !== a.sourceId) reasons.push(SEGMENT_REASON[b.segment]);
    else if (b.date.slice(0, 4) !== a.date.slice(0, 4)) reasons.push('CPP and EI start again for the new year');
    // From a printed cheque to a worked-out one with different pay (overtime or a one-off left out): that's the reason,
    // not CPP or EI, which only look lower because the pay is
    else if (a.printed && b.gross !== a.gross) reasons.push('regular pay only');
    else {
      if (a.ei > 0 && b.ei < a.ei) reasons.push(b.ei === 0 ? 'EI maxed out' : 'EI almost maxed out');
      if (a.cpp > 0 && b.cpp < a.cpp) reasons.push(b.cpp === 0 ? 'CPP maxed out' : 'CPP almost maxed out');
      if (a.cpp2 === 0 && b.cpp2 > 0) reasons.push('CPP2 starts');
      else if (a.cpp2 > 0 && b.cpp2 < a.cpp2) reasons.push(b.cpp2 === 0 ? 'CPP2 maxed out' : 'CPP2 almost maxed out');
      if (a.printed && !reasons.length && b.gross !== a.gross) reasons.push('regular pay only');
    }
    out.push({ date: b.date, from: a.net, to: b.net, reasons, automatic: b.sourceId === a.sourceId });
  }
  return out;
}

/* ── Income in a month ── */

/** An income source as saved: a typed-in monthly amount, its earlier amounts, and its pay history */
export interface IncomeLike extends PayHistory {
  amount: number;
  earlier?: { until: string; amount: number }[];
  /** When the earliest typed amount started ('YYYY-MM-DD'); nothing is counted before its month */
  since?: string;
}

/** The typed-in amount for a month: the earlier amount that covers it, otherwise today's. Nothing before `since`. */
export function typedAmountInMonth(source: IncomeLike, month: string): number {
  if (source.since && month < source.since.slice(0, 7)) return 0;
  const covering = (source.earlier ?? []).filter((e) => e.until >= month).sort((a, b) => a.until.localeCompare(b.until));
  return covering.length ? covering[0].amount : source.amount;
}

/**
 * A person's take-home income in a 'YYYY-MM' month. From the start of their pay history on, what was
 * paid that month (two months a year have three paycheques when paid every two weeks), including
 * severance and EI; before that, the typed-in amount.
 */
export function incomeInMonth(source: IncomeLike, month: string): number {
  const start = historyStartMonth(source);
  const paid = start ? paychequesInMonth(source, month) : [];
  const regular = start && month >= start
    ? paid.filter((c) => c.kind === 'pay').reduce((s, c) => s + c.net, 0)
    : typedAmountInMonth(source, month);
  const extra = paid.filter((c) => c.kind !== 'pay').reduce((s, c) => s + c.net, 0);
  return cents(regular + extra);
}

/** Changes as saved in Firestore, keeping only well-formed ones */
export function readChanges(value: unknown): IncomeChange[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
  return value
    .filter((c) => c && typeof c === 'object' && typeof c.id === 'string' && ['raise', 'job', 'ended', 'leave'].includes(c.kind) && typeof c.date === 'string' && day.test(c.date))
    .map((c) => {
      const out: IncomeChange = { id: c.id, kind: c.kind, date: c.date };
      if (typeof c.employer === 'string' && c.employer) out.employer = c.employer;
      if (typeof c.role === 'string' && c.role) out.role = c.role.slice(0, 80);
      if (num(c.salary) !== undefined) out.salary = num(c.salary);
      if (typeof c.frequency === 'string' && c.frequency in PAY_PERIODS) out.frequency = c.frequency;
      if (num(c.preTax) !== undefined) out.preTax = num(c.preTax);
      if (num(c.afterTax) !== undefined) out.afterTax = num(c.afterTax);
      if (typeof c.reason === 'string' && c.reason in ENDED_REASONS) out.reason = c.reason;
      if (num(c.severance) !== undefined) out.severance = num(c.severance);
      if (c.ei && typeof c.ei.start === 'string' && day.test(c.ei.start) && num(c.ei.weeks) !== undefined && num(c.ei.weekly) !== undefined) {
        out.ei = { start: c.ei.start, weeks: num(c.ei.weeks)!, weekly: num(c.ei.weekly)! };
      }
      const b = c.benefits;
      if (b && typeof b.start === 'string' && day.test(b.start) && (b.parentalOption === 'standard' || b.parentalOption === 'extended')) {
        out.benefits = {
          start: b.start, parentalOption: b.parentalOption,
          maternityWeeks: Math.min(MATERNITY_MAX_WEEKS, num(b.maternityWeeks) ?? 0), maternityWeekly: num(b.maternityWeekly) ?? 0,
          parentalWeeks: Math.min(PARENTAL_MAX_WEEKS[b.parentalOption as LeaveBenefits['parentalOption']], num(b.parentalWeeks) ?? 0),
          parentalWeekly: num(b.parentalWeekly) ?? 0,
        };
      }
      if (c.topUp && num(c.topUp.weekly) !== undefined && num(c.topUp.weeks) !== undefined) {
        out.topUp = { weekly: num(c.topUp.weekly)!, weeks: num(c.topUp.weeks)! };
      }
      if (typeof c.returnDate === 'string' && day.test(c.returnDate)) out.returnDate = c.returnDate;
      return out;
    });
}

/** Paystubs as saved in Firestore, keeping only well-formed ones */
export function readPaystubs(value: unknown): Paystub[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const stubs = value.filter((s): s is Paystub =>
    s && typeof s === 'object'
    && typeof s.id === 'string'
    && typeof s.payDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.payDate)
    && typeof s.frequency === 'string' && s.frequency in PAY_PERIODS
    && typeof s.net === 'number');
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  return stubs.map((s) => ({
    id: s.id, frequency: s.frequency, payDate: s.payDate, net: s.net,
    ...(str(s.employer) ? { employer: str(s.employer) } : {}),
    ...(str(s.role) ? { role: str(s.role)!.slice(0, 80) } : {}),
    ...(str(s.jobStart) && /^\d{4}-\d{2}-\d{2}$/.test(s.jobStart!) ? { jobStart: s.jobStart } : {}),
    ...(str(s.uploadedBy) ? { uploadedBy: str(s.uploadedBy) } : {}),
    ...(str(s.uploadedAt) ? { uploadedAt: str(s.uploadedAt) } : {}),
    gross: num(s.gross), regularGross: num(s.regularGross ?? s.gross), taxableBenefits: num(s.taxableBenefits),
    preTax: num(s.preTax), afterTax: num(s.afterTax), tax: num(s.tax), cpp: num(s.cpp), cpp2: num(s.cpp2), ei: num(s.ei),
    ytd: {
      gross: num(s.ytd?.gross), taxableBenefits: num(s.ytd?.taxableBenefits),
      cpp: num(s.ytd?.cpp), cpp2: num(s.ytd?.cpp2), ei: num(s.ytd?.ei),
    },
  }));
}
