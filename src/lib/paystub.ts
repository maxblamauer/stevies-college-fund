import type { ReadPaystubResult } from '../../functions/src/paystubReader';
import {
  PAY_PERIODS, contributions, hasRatesFor, maxCpp, payChanges, paychequesInYear, payrollYear,
  type PayFrequency, type PayHistory, type Paycheque, type PayChange, type Paystub,
} from '../../functions/src/payroll';

const cents = (n: number) => Math.round(n * 100) / 100;
const total = (xs: number[]) => cents(xs.reduce((s, x) => s + x, 0));

/** The amounts on the review form, as text while they're typed */
export interface PaystubForm {
  payDate: string;
  employer: string;
  /** Job title, optional */
  role: string;
  /** When the job started, optional (YYYY-MM-DD) */
  jobStart: string;
  gross: string;
  regularGross: string;
  taxableBenefits: string;
  tax: string;
  cpp: string;
  cpp2: string;
  ei: string;
  preTax: string;
  afterTax: string;
  net: string;
  ytdGross: string;
  ytdTaxableBenefits: string;
  ytdCpp: string;
  ytdCpp2: string;
  ytdEi: string;
}

/**
 * What Claude read, added up into the amounts the projection needs. When CPP and CPP2 are printed as
 * one line, the part past the year's maximum CPP is CPP2.
 */
export function formFromRead(read: ReadPaystubResult): PaystubForm {
  const cash = read.earnings.filter((e) => e.kind === 'cash');
  const benefits = read.earnings.filter((e) => e.kind === 'taxableBenefit');
  const sumOf = (kind: ReadPaystubResult['deductions'][number]['kind'], col: 'current' | 'ytd') =>
    total(read.deductions.filter((d) => d.kind === kind).map((d) => d[col]));

  const gross = cash.length ? total(cash.map((e) => e.current)) : read.grossCurrent;
  const regular = cash.some((e) => e.regular) ? total(cash.filter((e) => e.regular).map((e) => e.current)) : gross;
  const ytdGross = cash.length && cash.some((e) => e.ytd > 0) ? total(cash.map((e) => e.ytd)) : read.grossYtd;

  let cpp = sumOf('cpp', 'current');
  let cpp2 = sumOf('cpp2', 'current');
  let ytdCpp = sumOf('cpp', 'ytd');
  let ytdCpp2 = sumOf('cpp2', 'ytd');
  const max = maxCpp(payrollYear(+read.payDate.slice(0, 4) || new Date().getFullYear()));
  if (!read.deductions.some((d) => d.kind === 'cpp2') && ytdCpp > max + 0.5) {
    // One combined line: the year's CPP can't pass its maximum, so the rest is CPP2
    const before = ytdCpp - cpp;
    ytdCpp2 = cents(ytdCpp - max);
    ytdCpp = max;
    const cppNow = cents(Math.max(0, max - before));
    cpp2 = cents(cpp - cppNow);
    cpp = cppNow;
  }

  const s = (n: number) => (n ? String(cents(n)) : '0');
  return {
    payDate: /^\d{4}-\d{2}-\d{2}$/.test(read.payDate) ? read.payDate : '',
    employer: read.employer,
    role: read.jobTitle ?? '',
    jobStart: '',
    gross: s(gross),
    regularGross: s(regular),
    taxableBenefits: s(total(benefits.map((e) => e.current))),
    tax: s(sumOf('incomeTax', 'current')),
    cpp: s(cpp),
    cpp2: s(cpp2),
    ei: s(sumOf('ei', 'current')),
    preTax: s(sumOf('beforeTax', 'current')),
    afterTax: s(sumOf('afterTax', 'current')),
    net: s(read.netCurrent),
    ytdGross: s(ytdGross),
    ytdTaxableBenefits: s(total(benefits.map((e) => e.ytd))),
    ytdCpp: s(ytdCpp),
    ytdCpp2: s(ytdCpp2),
    ytdEi: s(sumOf('ei', 'ytd')),
  };
}

/** The form as a paystub, or what's missing */
export function stubFromForm(
  form: PaystubForm, frequency: PayFrequency, extra: { id: string; uploadedBy?: string; uploadedAt?: string },
): Paystub | string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.payDate)) return 'Add the pay date.';
  if (form.jobStart && (!/^\d{4}-\d{2}-\d{2}$/.test(form.jobStart) || form.jobStart > form.payDate)) return 'The job started on or before this pay date.';
  const n = (v: string) => (v.trim() === '' ? 0 : Number(v));
  const amounts = {
    gross: n(form.gross), regularGross: n(form.regularGross), taxableBenefits: n(form.taxableBenefits),
    tax: n(form.tax), cpp: n(form.cpp), cpp2: n(form.cpp2), ei: n(form.ei),
    preTax: n(form.preTax), afterTax: n(form.afterTax), net: n(form.net),
  };
  const ytd = { gross: n(form.ytdGross), taxableBenefits: n(form.ytdTaxableBenefits), cpp: n(form.ytdCpp), cpp2: n(form.ytdCpp2), ei: n(form.ytdEi) };
  if ([...Object.values(amounts), ...Object.values(ytd)].some((v) => !Number.isFinite(v) || v < 0)) return 'Amounts must be numbers, 0 or more.';
  if (amounts.gross <= 0) return 'Add the gross pay.';
  if (amounts.net <= 0) return 'Add the net pay.';
  if (amounts.regularGross <= 0) return 'Add the regular pay (gross without overtime or bonuses).';
  if (amounts.regularGross > amounts.gross + 0.005) return 'Regular pay can’t be more than gross pay.';
  if (ytd.gross < amounts.gross - 0.005) return 'Year-to-date gross can’t be less than this paycheque’s gross.';
  return {
    id: extra.id, frequency, payDate: form.payDate,
    ...(form.employer.trim() ? { employer: form.employer.trim() } : {}),
    ...(form.role.trim() ? { role: form.role.trim().slice(0, 80) } : {}),
    ...(form.jobStart && form.jobStart < form.payDate ? { jobStart: form.jobStart } : {}),
    ...amounts, ytd,
    ...(extra.uploadedBy ? { uploadedBy: extra.uploadedBy } : {}),
    ...(extra.uploadedAt ? { uploadedAt: extra.uploadedAt } : {}),
  };
}

export interface StubCheck { ok: boolean; text: string }

/** Does what was read hang together: does it add up to the net pay, and do CPP and EI follow the rules? */
export function checkStub(stub: Paystub, period?: { start: string; end: string }): StubCheck[] {
  const out: StubCheck[] = [];
  const year = +stub.payDate.slice(0, 4);
  const money = (v: number) => `$${v.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const deducted = cents(stub.tax + stub.cpp + stub.cpp2 + stub.ei + stub.preTax + stub.afterTax);
  const diff = cents(stub.gross - deducted - stub.net);
  out.push(Math.abs(diff) < 0.02
    ? { ok: true, text: `Gross less deductions is the net pay printed (${money(stub.net)}).` }
    : { ok: false, text: `Gross less deductions is ${money(stub.gross - deducted)}, but the paystub says ${money(stub.net)} net. A deduction may be missing, or a payment that isn’t taxed (like an expense refund) is included.` });

  const y = payrollYear(year);
  const periods = PAY_PERIODS[stub.frequency];
  const before = {
    pensionable: Math.max(0, stub.ytd.gross + stub.ytd.taxableBenefits - stub.gross - stub.taxableBenefits),
    cpp: Math.max(0, stub.ytd.cpp - stub.cpp), cpp2: Math.max(0, stub.ytd.cpp2 - stub.cpp2), ei: Math.max(0, stub.ytd.ei - stub.ei),
  };
  const expected = contributions(y, periods, stub.gross, stub.taxableBenefits, before);
  for (const [key, name] of [['cpp', 'CPP'], ['cpp2', 'CPP2'], ['ei', 'EI']] as const) {
    const ok = Math.abs(expected[key] - stub[key]) <= 1;
    if (ok && stub[key] === 0 && expected[key] === 0) continue;
    out.push(ok
      ? { ok: true, text: `${name} matches the ${year} rules (${money(stub[key])}).` }
      : { ok: false, text: `${name} is ${money(stub[key])}; the ${year} rules give ${money(expected[key])}. Check the pay frequency and the year-to-date amounts.` });
  }

  if (!hasRatesFor(year)) out.push({ ok: false, text: `The app doesn’t have ${year}’s rates yet, so it uses the nearest year’s.` });

  if (period?.start && period.end) {
    const days = Math.round((Date.parse(period.end) - Date.parse(period.start)) / 86_400_000) + 1;
    const fits = { weekly: days === 7, biweekly: days === 14, semimonthly: days >= 13 && days <= 16, monthly: days >= 28 && days <= 31 }[stub.frequency];
    if (Number.isFinite(days) && days > 0 && !fits) out.push({ ok: false, text: `The pay period printed is ${days} days long. Check the pay frequency.` });
  }
  return out;
}

export const payMoney = (n: number) => n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });

/** 'YYYY-MM-DD' as 'Jan 2, 2027' */
export const payDay = (iso: string) =>
  new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });

/** The next paycheque from a day on ('YYYY-MM-DD'), and the next time take-home pay changes */
export function nextPay(history: PayHistory, today: string): { next?: Paycheque; change?: PayChange } {
  const y = +today.slice(0, 4);
  const cheques = [...paychequesInYear(history, y), ...paychequesInYear(history, y + 1)];
  const next = cheques.find((c) => c.date >= today);
  // A step of a few dollars (the last partial EI premium) isn't worth pointing out
  const change = payChanges(cheques).find((c) => c.date > (next?.date ?? today) && Math.abs(c.to - c.from) >= 25);
  return { next, change };
}
