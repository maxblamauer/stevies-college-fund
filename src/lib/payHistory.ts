import {
  ENDED_REASONS, FREQUENCY_LABELS, PAY_PERIODS, historyStartMonth, payChanges, paySegments, paychequesInYear, sortChanges, sortStubs,
  type IncomeChange, type PayFrequency, type PayHistory, type PaySegment, type Paystub, type TypedJob,
} from '../../functions/src/payroll';
import { payDay, payMoney } from './paystub';

/** One entry in a person's pay history, in words, newest first in lists */
export interface HistoryEntry {
  id: string;
  date: string;
  kind: 'stub' | IncomeChange['kind'];
  text: string;
  /** Dated after today: a plan, not yet history */
  planned: boolean;
}

const yearly = (n: number) => `${payMoney(Math.round(n)).replace(/\.00$/, '')} a year`;

export function changeText(c: IncomeChange): string {
  if (c.kind === 'raise') return `Raise to ${yearly(c.salary ?? 0)}, from ${payDay(c.date)}`;
  if (c.kind === 'job') {
    return `${c.employer ? `Started at ${c.employer}` : 'New job'}, first paycheque ${payDay(c.date)}: ${yearly(c.salary ?? 0)}, ${FREQUENCY_LABELS[c.frequency ?? 'biweekly'].toLowerCase()}`;
  }
  if (c.kind === 'leave') {
    const b = c.benefits;
    const parts = [`Maternity or parental leave, last paycheque ${payDay(c.date)}`];
    if (b && b.maternityWeeks > 0) parts.push(`maternity ${payMoney(b.maternityWeekly)} a week for ${b.maternityWeeks} weeks`);
    if (b && b.parentalWeeks > 0) parts.push(`${b.parentalOption === 'extended' ? 'extended ' : ''}parental ${payMoney(b.parentalWeekly)} a week for ${b.parentalWeeks} weeks`);
    if (b && (b.maternityWeeks > 0 || b.parentalWeeks > 0)) parts.push(`EI from ${payDay(b.start)}`);
    if (c.topUp) parts.push(`top-up ${payMoney(c.topUp.weekly)} a week for ${c.topUp.weeks} weeks`);
    parts.push(c.returnDate ? `back ${payDay(c.returnDate)}` : 'no return date yet');
    return parts.join(' · ');
  }
  const parts = [`${ENDED_REASONS[c.reason ?? 'other']}, last paycheque ${payDay(c.date)}`];
  if (c.severance) parts.push(`${payMoney(c.severance)} severance`);
  if (c.ei) parts.push(`EI ${payMoney(c.ei.weekly)} a week for ${c.ei.weeks} weeks from ${payDay(c.ei.start)}`);
  return parts.join(' · ');
}

export function stubText(s: Paystub): string {
  return `Paystub ${payDay(s.payDate)}${s.employer ? `, ${s.employer}` : ''}: ${payMoney(s.net)} take-home, ${FREQUENCY_LABELS[s.frequency].toLowerCase()}`;
}

/** Paystubs and changes together, newest first */
export function historyEntries(h: PayHistory, today: string): HistoryEntry[] {
  return [
    ...sortStubs(h.paystubs ?? []).map((s) => ({ id: s.id, date: s.payDate, kind: 'stub' as const, text: stubText(s), planned: s.payDate > today })),
    ...sortChanges(h.changes ?? []).map((c) => ({ id: c.id, date: c.date, kind: c.kind, text: changeText(c), planned: c.date > today })),
  ].sort((a, b) => b.date.localeCompare(a.date));
}

export function hasHistory(h: PayHistory): boolean {
  return Boolean(h.paystubs?.length || h.changes?.length);
}

/** The stretch of pay in effect on a day, if any */
export function segmentOn(h: PayHistory, day: string): PaySegment | undefined {
  return paySegments(h).filter((s) => s.start <= day).at(-1);
}

/** Yearly pay before deductions in a stretch of work */
export function segmentSalary(s: PaySegment): number {
  return s.regularGross * PAY_PERIODS[s.frequency];
}

/** Where they are on a day, in words: who pays them and how often, or since when they haven't worked */
export function statusText(h: PayHistory, day: string): string | null {
  const seg = segmentOn(h, day);
  if (!seg) return null;
  if (seg.kind === 'ended') return `Not working since ${payDay(seg.change!.date)}`;
  if (seg.kind === 'leave') {
    const back = seg.change!.returnDate;
    return `On leave since ${payDay(seg.change!.date)}${back ? `, back ${payDay(back)}` : ''}`;
  }
  return `${FREQUENCY_LABELS[seg.frequency]}${seg.employerName ? `, ${seg.employerName}` : ''} · ${yearly(segmentSalary(seg))} before deductions`;
}

/* ── A person's pay as a timeline: one group per job, newest first, each with its entries ── */

export interface TimelineEntry {
  key: string;
  date: string;
  /** What it is, and what can be done with it: a paystub can be replaced, a recorded change edited or undone,
   * a typed amount edited; automatic lines (CPP and EI) and going back after a leave are only shown */
  kind: 'stub' | 'raise' | 'job' | 'ended' | 'leave' | 'return' | 'auto' | 'typed' | 'start';
  title: string;
  detail?: string;
  /** Dated after today */
  planned: boolean;
  change?: IncomeChange;
  stub?: Paystub;
}

export interface TimelineGroup {
  key: string;
  /** job: a stretch at one employer. typed: the monthly amounts typed in, before any paystub */
  kind: 'job' | 'typed';
  title: string;
  /** First day, and the last (null while it carries on) */
  from: string;
  to: string | null;
  frequency?: PayFrequency;
  /** Yearly pay before deductions, the latest in the group */
  salary?: number;
  /** The job title, the latest in the group */
  role?: string;
  /** The job ended, or they're on leave from it now */
  status?: string;
  /** typed: the months it covers, in words */
  range?: string;
  entries: TimelineEntry[];
}

const prevMonthKey = (key: string) => {
  const [y, m] = key.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};
const nextMonthKey = (key: string) => {
  const [y, m] = key.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};
const dayBefore = (iso: string) => {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - 86_400_000);
  return d.toISOString().slice(0, 10);
};
const sameName = (a?: string, b?: string) => !a || !b || a.trim().toLowerCase() === b.trim().toLowerCase();

function entryFor(seg: PaySegment, today: string): TimelineEntry | null {
  const c = seg.change;
  const planned = seg.start > today;
  if (seg.kind === 'stub' && seg.stub) {
    return {
      key: `stub:${seg.id}`, date: seg.stub.payDate, kind: 'stub', planned, stub: seg.stub,
      title: 'Paystub', detail: `${payMoney(seg.stub.net)} take-home a cheque, ${FREQUENCY_LABELS[seg.stub.frequency].toLowerCase()}`,
    };
  }
  if (!c) return null;
  if (seg.kind === 'raise') {
    return {
      key: `raise:${c.id}`, date: c.date, kind: 'raise', planned, change: c,
      title: c.role ? `Promoted to ${c.role}, ${yearly(c.salary ?? 0)}` : `Raise to ${yearly(c.salary ?? 0)}`, detail: `From ${payDay(c.date)}`,
    };
  }
  if (seg.kind === 'job') {
    return {
      key: `job:${c.id}`, date: c.date, kind: 'job', planned, change: c, title: c.role ? `Started as ${c.role}` : 'Started',
      detail: `${yearly(c.salary ?? 0)}, ${FREQUENCY_LABELS[c.frequency ?? 'biweekly'].toLowerCase()}`,
    };
  }
  if (seg.kind === 'return') {
    return { key: `return:${c.id}`, date: seg.start, kind: 'return', planned, title: 'Back from leave', detail: `Same job and pay from ${payDay(seg.start)}` };
  }
  if (seg.kind === 'leave') {
    // The details after "…, last paycheque <date>"
    const detail = changeText(c).split(' · ').slice(1).join(' · ');
    return { key: `leave:${c.id}`, date: c.date, kind: 'leave', planned: c.date > today, change: c, title: 'Maternity or parental leave', detail: `Last paycheque ${payDay(c.date)}${detail ? ` · ${detail}` : ''}` };
  }
  const detail = changeText(c).split(' · ').slice(1).join(' · ');
  return {
    key: `ended:${c.id}`, date: c.date, kind: 'ended', planned: c.date > today, change: c,
    title: ENDED_REASONS[c.reason ?? 'other'], detail: `Last paycheque ${payDay(c.date)}${detail ? ` · ${detail}` : ''}`,
  };
}

/**
 * The pay history as groups, newest first: each job (from a paystub or a recorded new job) with its paystubs,
 * raises, leaves and ending, plus coming changes in take-home from CPP and EI; then the typed-in amounts before it
 */
export function timelineGroups(
  h: PayHistory & { amount?: number; earlier?: { until: string; amount: number; job?: TypedJob }[]; job?: TypedJob; since?: string },
  today: string,
): TimelineGroup[] {
  const groups: TimelineGroup[] = [];
  let open: TimelineGroup | null = null;
  let openName: string | undefined;
  for (const seg of paySegments(h)) {
    const entry = entryFor(seg, today);
    const startsJob = seg.kind === 'job' || (seg.kind === 'stub' && (!open || open.to !== null || !sameName(openName, seg.employerName)));
    if (startsJob) {
      if (open && open.to === null) open.to = dayBefore(seg.start);
      open = { key: `job:${seg.id}`, kind: 'job', title: seg.employerName?.trim() || 'Job', from: seg.start, to: null, entries: [] };
      openName = seg.employerName;
      groups.push(open);
    }
    if (!open) continue;
    if (!open.title || open.title === 'Job') open.title = seg.employerName?.trim() || open.title;
    // A paystub that says when its job started: that's when the group starts
    if (seg.stub?.jobStart && seg.start < seg.stub.payDate) {
      if (startsJob) open.from = seg.start;
      open.entries.push({ key: `start:${seg.id}`, date: seg.start, kind: 'start', planned: seg.start > today, title: 'Started', detail: `Counted at the ${payDay(seg.stub.payDate)} paystub’s pay` });
    }
    if (entry) open.entries.push(entry);
    // Today's pay, or the first pay of a job that hasn't started yet
    if (seg.regularGross > 0 && (seg.kind === 'stub' || seg.kind === 'raise' || seg.kind === 'job' || seg.kind === 'return')
      && (seg.start <= today || open.salary === undefined)) {
      open.frequency = seg.frequency;
      open.salary = segmentSalary(seg);
      if (seg.roleName) open.role = seg.roleName;
    }
    if (seg.kind === 'ended') open.to = seg.change!.date;
  }
  // Where they are today, in each group's words
  const now = segmentOn(h, today);
  for (const g of groups) {
    const last = g.entries.findLast((e) => !e.planned);
    if (g.to !== null && last?.kind === 'ended') g.status = 'Ended';
    else if (g.to === null && now?.kind === 'leave' && last?.kind === 'leave') g.status = 'On leave';
  }

  // Coming changes in take-home that nothing recorded caused (CPP, CPP2 and EI maxing out, the new year), for a year ahead
  const y = +today.slice(0, 4);
  const yearOut = `${y + 1}${today.slice(4)}`;
  const cheques = [...paychequesInYear(h, y), ...paychequesInYear(h, y + 1)];
  for (const ch of payChanges(cheques)) {
    if (!ch.automatic || ch.date <= today || ch.date > yearOut || Math.abs(ch.to - ch.from) < 25) continue;
    // The partial last deduction is a step on the way: the cheque after it says what's maxed out
    if (ch.reasons.length > 0 && ch.reasons.every((r) => r.includes('almost'))) continue;
    const g = groups.findLast((x) => x.kind === 'job' && x.from <= ch.date && (x.to === null || x.to >= ch.date));
    g?.entries.push({
      key: `auto:${ch.date}`, date: ch.date, kind: 'auto', planned: true,
      title: `${payMoney(ch.to)} a cheque`, detail: ch.reasons.join(', ').replace(/^./, (c) => c.toUpperCase()),
    });
  }
  const yearsOf = (date: string) => [...paychequesInYear(h, +date.slice(0, 4)), ...paychequesInYear(h, +date.slice(0, 4) + 1)];
  for (const g of groups) {
    for (const e of g.entries) {
      if (e.kind !== 'raise' && e.kind !== 'job' && e.kind !== 'return') continue;
      const id = e.kind === 'return' ? `${e.key.slice('return:'.length)}:return` : e.change!.id;
      const first = yearsOf(e.date).find((c) => c.kind === 'pay' && c.sourceId === id);
      if (!first) continue;
      const from = first.date === e.date ? '' : ` from ${payDay(first.date)}`;
      if (e.kind === 'raise') e.detail = `${payMoney(first.net)} a cheque${from}`;
      else if (e.kind === 'job') e.detail = `${e.detail} · ${payMoney(first.net)} a cheque`;
      else e.detail = `${payMoney(first.net)} a cheque again${from}`;
    }
  }
  // Newest first; on the same day a job ending or a leave comes after (so above) its last paycheque, automatic lines last
  const rank = (e: TimelineEntry) => (e.kind === 'ended' || e.kind === 'leave' ? 0 : e.kind === 'auto' ? 2 : 1);
  for (const g of groups) g.entries.sort((a, b) => b.date.localeCompare(a.date) || rank(a) - rank(b));
  groups.reverse();

  // The typed-in monthly amounts: before the pay history, or all of it when there's none. Amounts from the same
  // employer make one group, like a job; amounts without one go together under a plain heading.
  if (h.amount !== undefined) {
    const start = historyStartMonth(h);
    const rows = typedRows({ ...h, amount: h.amount });
    const label = (from: string | null, until: string | null) => (from
      ? (until ? (from === until ? monthLabel(from) : `${monthLabel(from)} to ${monthLabel(until)}`) : `Since ${monthLabel(from)}`)
      : (until ? `Up to ${monthLabel(until)}` : 'Every month'));
    const typed: TimelineGroup[] = [];
    rows.forEach((r, i) => {
      const name = r.job?.employer?.trim() ?? '';
      const last = typed.at(-1);
      const entry: TimelineEntry = {
        key: `typed:${i}`, date: r.from ? `${r.from}-01` : '0000-01-01', kind: 'typed', planned: false,
        title: `${payMoney(r.amount)} a month`, detail: label(r.from, r.until),
      };
      if (last && last.title === name) {
        last.entries.push(entry);
        last.to = r.until ? `${r.until}-28` : null;
        last.range = label(rowsFrom(last), r.until);
      } else {
        typed.push({
          key: name ? `typed:${i}` : `typed:plain:${i}`, kind: 'typed', title: name, from: entry.date,
          to: r.until ? `${r.until}-28` : null, entries: [entry], range: label(r.from, r.until),
        });
      }
      const g = typed.at(-1)!;
      if (r.job?.frequency) g.frequency = r.job.frequency;
      if (r.job?.role) g.role = r.job.role;
      if (r.job?.salary) g.salary = r.job.salary;
    });
    // When the earliest amount started, as the first line of its group
    if (h.since && typed.length) {
      typed[0].from = h.since;
      typed[0].entries.unshift({ key: 'typed:start', date: h.since, kind: 'start', planned: false, title: 'Started' });
    }
    for (const g of typed) {
      if (!g.title) g.title = start ? 'Before the paystub' : 'Monthly take-home';
      g.entries.reverse();
    }
    groups.push(...typed.reverse());
  }
  return groups;
}

/** The first month of a typed group, from its oldest entry */
function rowsFrom(g: TimelineGroup): string | null {
  return g.from === '0000-01-01' ? null : g.from.slice(0, 7);
}

function monthLabel(key: string): string {
  return new Date(+key.slice(0, 4), +key.slice(5, 7) - 1, 1).toLocaleDateString('en-CA', { month: 'short', year: 'numeric' });
}

/**
 * The typed-in monthly amounts, oldest first, each from its month (none for the first) until its last month
 * (none while it carries on). Amounts the pay history has taken over are left out, and the last one ends
 * the month before the history starts.
 */
export function typedRows(h: PayHistory & { amount: number; earlier?: { until: string; amount: number; job?: TypedJob }[]; job?: TypedJob; since?: string }): { from: string | null; until: string | null; amount: number; job?: TypedJob }[] {
  const start = historyStartMonth(h);
  const earlier = [...(h.earlier ?? [])].sort((a, b) => a.until.localeCompare(b.until));
  const all = [...earlier.map((e) => ({ amount: e.amount, until: e.until as string | null, job: e.job })), { amount: h.amount, until: null as string | null, job: h.job }]
    .map((r, i, xs) => ({ ...r, from: i > 0 ? nextMonthKey(xs[i - 1].until!) : (h.since?.slice(0, 7) ?? null) }));
  if (!start) return all;
  const before = prevMonthKey(start);
  const kept = all.filter((r) => r.from === null || r.from < start);
  return kept.map((r, i) => ({ ...r, until: i === kept.length - 1 || (r.until && r.until > before) ? before : r.until }));
}
