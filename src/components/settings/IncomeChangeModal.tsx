import { useMemo, useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { auth, db } from '../../firebase';
import { Modal, ModalBodyPanel } from '../ui/Modal';
import type { IncomeSource } from '../../types';
import {
  ENDED_REASONS, FREQUENCY_LABELS, MATERNITY_MAX_WEEKS, PARENTAL_MAX_WEEKS, PAY_PERIODS, eiWeeklyEstimate, incomeInMonth,
  payDatesInYear, paychequesInYear, sortChanges, type IncomeChange, type LeaveBenefits, type PayFrequency,
} from '../../../functions/src/payroll';
import { payDay, payMoney } from '../../lib/paystub';
import { changeText, segmentOn, segmentSalary } from '../../lib/payHistory';
import { todayIso } from '../../lib/cycle';

type Kind = IncomeChange['kind'];

const KINDS: { kind: Kind; label: string; hint: string }[] = [
  { kind: 'raise', label: 'A raise', hint: 'Same job, new pay' },
  { kind: 'job', label: 'A new job', hint: 'New employer, or back to work' },
  { kind: 'leave', label: 'Maternity or parental leave', hint: 'EI benefits, then back to the same job' },
  { kind: 'ended', label: 'The job ended', hint: 'Laid off, quit, or another leave' },
];

/** Weeks of parental benefits one parent can take; the most when shared */
const PARENTAL_ONE_PARENT = { standard: 35, extended: 61 };
const PARENTAL_RATE = { standard: 0.55, extended: 0.33 };

const addDays = (iso: string, days: number) => {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) + days * 86_400_000);
  return d.toISOString().slice(0, 10);
};
const monthLabel = (key: string) => new Date(+key.slice(0, 4), +key.slice(5, 7) - 1, 1).toLocaleDateString('en-CA', { month: 'short', year: 'numeric' });

interface Props {
  householdId: string;
  source: IncomeSource & { id: string };
  /** Edit this change instead of adding one */
  initial?: IncomeChange;
  /** Start on this kind (picked from the Add menu) */
  initialKind?: Kind;
  onClose: () => void;
  onSaved: () => void;
}

const TITLES: Record<Kind, string> = { raise: 'A raise', job: 'A new job', leave: 'Maternity or parental leave', ended: 'The job ended' };

/**
 * Record a raise, a new job, a leave, or a job ending, from a date on. It's added to the person's history:
 * months before that date keep what was earned then.
 */
export function IncomeChangeModal({ householdId, source: full, initial, initialKind, onClose, onSaved }: Props) {
  const today = todayIso();
  // The history without the change being edited: what it's compared with, and what it's saved into
  const source = useMemo(
    () => (initial ? { ...full, changes: (full.changes ?? []).filter((c) => c.id !== initial.id) } : full),
    [full, initial],
  );
  const str = (n: number | undefined) => (n === undefined ? '' : String(n));
  const b0 = initial?.benefits;
  const [kind, setKind] = useState<Kind | ''>(initial?.kind ?? initialKind ?? '');
  const [date, setDate] = useState(initial?.date ?? today);
  // A raise starts from today's pay
  const [salary, setSalary] = useState(() => {
    if (initial) return str(initial.salary);
    const now = initialKind === 'raise' ? segmentOn(full, addDays(today, -1)) : undefined;
    return now && now.kind !== 'ended' && now.kind !== 'leave' ? String(Math.round(segmentSalary(now))) : '';
  });
  const [employer, setEmployer] = useState(initial?.employer ?? '');
  const [role, setRole] = useState(initial?.role ?? '');
  const [frequency, setFrequency] = useState<PayFrequency | ''>(initial?.frequency ?? '');
  const [preTax, setPreTax] = useState(str(initial?.preTax));
  const [afterTax, setAfterTax] = useState(str(initial?.afterTax));
  const [reason, setReason] = useState<NonNullable<IncomeChange['reason']>>(initial?.reason ?? 'laidOff');
  const [severance, setSeverance] = useState(str(initial?.severance));
  const [eiOn, setEiOn] = useState(Boolean(initial?.ei));
  // Follows the last paycheque (4 weeks after) until it's changed by hand
  const [eiStartTyped, setEiStartTyped] = useState(initial?.ei?.start ?? b0?.start ?? '');
  const [eiWeeks, setEiWeeks] = useState(str(initial?.ei?.weeks));
  const [eiWeekly, setEiWeekly] = useState(() => {
    if (initial) return str(initial.ei?.weekly);
    const now = initialKind === 'ended' ? segmentOn(full, addDays(today, -1)) : undefined;
    return now && now.kind !== 'ended' && now.kind !== 'leave' ? String(eiWeeklyEstimate(segmentSalary(now), +today.slice(0, 4))) : '';
  });
  // Leave: maternity (birth parent only), then parental
  const [birthParent, setBirthParent] = useState(b0 ? b0.maternityWeeks > 0 : true);
  const [matWeeks, setMatWeeks] = useState(b0 ? String(b0.maternityWeeks) : String(MATERNITY_MAX_WEEKS));
  const [matWeeklyTyped, setMatWeeklyTyped] = useState(b0?.maternityWeeks ? String(b0.maternityWeekly) : '');
  const [parOption, setParOption] = useState<LeaveBenefits['parentalOption']>(b0?.parentalOption ?? 'standard');
  const [parWeeks, setParWeeks] = useState(b0 ? String(b0.parentalWeeks) : String(PARENTAL_ONE_PARENT.standard));
  const [parWeeklyTyped, setParWeeklyTyped] = useState(b0?.parentalWeeks ? String(b0.parentalWeekly) : '');
  const [topUpOn, setTopUpOn] = useState(Boolean(initial?.topUp));
  const [topUpWeekly, setTopUpWeekly] = useState(str(initial?.topUp?.weekly));
  const [topUpWeeks, setTopUpWeeks] = useState(str(initial?.topUp?.weeks));
  const [returning, setReturning] = useState(initial ? Boolean(initial.returnDate) : true);
  const [returnTyped, setReturnTyped] = useState(initial?.returnDate ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [id] = useState(() => initial?.id ?? crypto.randomUUID());

  const day = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';
  const eiStart = eiStartTyped || (day ? addDays(day, 28) : '');
  // What they were paid just before the change
  const before = day ? segmentOn(source, addDays(day, -1)) : undefined;
  const working = before && before.kind !== 'ended' && before.kind !== 'leave' ? before : undefined;

  const num = (v: string) => (v.trim() === '' ? 0 : Number(v));

  // Leave: EI estimates from the pay before it, and the first payday back on the same schedule
  // The year's maximum when the benefits start
  const leaveYear = /^\d{4}/.test(eiStart) ? +eiStart.slice(0, 4) : day ? +day.slice(0, 4) : 0;
  const salaryBefore = working ? segmentSalary(working) : 0;
  const matWeekly = matWeeklyTyped || (working ? String(eiWeeklyEstimate(salaryBefore, leaveYear, 0.55)) : '');
  const parWeekly = parWeeklyTyped || (working ? String(eiWeeklyEstimate(salaryBefore, leaveYear, PARENTAL_RATE[parOption])) : '');
  const leaveWeeks = (birthParent ? num(matWeeks) : 0) + num(parWeeks);
  const returnDefault = useMemo(() => {
    if (!day || !working || !(leaveWeeks >= 0)) return '';
    // A week's wait, then the benefit weeks; back on the first payday after
    const target = addDays(day, 7 * (1 + Math.round(leaveWeeks)));
    const y = +target.slice(0, 4);
    return [...payDatesInYear(working.frequency, working.anchor, y), ...payDatesInYear(working.frequency, working.anchor, y + 1)]
      .find((d) => d >= target) ?? target;
  }, [day, working, leaveWeeks]);
  const returnDate = returnTyped || returnDefault;

  /** The change as it would be saved, or what's missing */
  const draft = useMemo((): IncomeChange | string => {
    if (!kind) return 'Choose what changed.';
    if (!day) return 'Add the date.';
    if (kind === 'raise') {
      if (!working) return 'A raise needs a job before it: upload a paystub or record the job first.';
      if (!(num(salary) > 0)) return 'Add the new yearly pay.';
      return { id, kind, date: day, salary: num(salary), ...(role.trim() ? { role: role.trim().slice(0, 80) } : {}) };
    }
    if (kind === 'job') {
      if (!frequency) return 'How often does the new job pay?';
      if (!(num(salary) > 0)) return 'Add the yearly pay.';
      if ([preTax, afterTax].some((v) => !Number.isFinite(num(v)) || num(v) < 0)) return 'Deductions must be 0 or more.';
      return {
        id, kind, date: day, salary: num(salary), frequency,
        ...(employer.trim() ? { employer: employer.trim().slice(0, 80) } : {}),
        ...(role.trim() ? { role: role.trim().slice(0, 80) } : {}),
        ...(num(preTax) > 0 ? { preTax: num(preTax) } : {}),
        ...(num(afterTax) > 0 ? { afterTax: num(afterTax) } : {}),
      };
    }
    if (kind === 'leave') {
      if (!working) return 'A leave needs a job before it: upload a paystub or record the job first.';
      const mw = birthParent ? num(matWeeks) : 0;
      const pw = num(parWeeks);
      if (!Number.isFinite(mw) || mw < 0 || mw > MATERNITY_MAX_WEEKS) return `Maternity benefits are up to ${MATERNITY_MAX_WEEKS} weeks.`;
      if (!Number.isFinite(pw) || pw < 0 || pw > PARENTAL_MAX_WEEKS[parOption]) return `${parOption === 'extended' ? 'Extended' : 'Standard'} parental benefits are up to ${PARENTAL_MAX_WEEKS[parOption]} weeks, shared between parents.`;
      if (mw + pw > 0) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(eiStart)) return 'Add the date of the first EI payment.';
        if (eiStart <= day) return 'The first EI payment comes after the last paycheque.';
        if (mw > 0 && !(num(matWeekly) > 0)) return 'Add the maternity benefit a week.';
        if (pw > 0 && !(num(parWeekly) > 0)) return 'Add the parental benefit a week.';
      }
      const change: IncomeChange = { id, kind, date: day };
      if (mw + pw > 0) {
        change.benefits = {
          start: eiStart, maternityWeeks: Math.round(mw), maternityWeekly: mw > 0 ? num(matWeekly) : 0,
          parentalOption: parOption, parentalWeeks: Math.round(pw), parentalWeekly: pw > 0 ? num(parWeekly) : 0,
        };
      }
      if (topUpOn) {
        if (!(num(topUpWeekly) > 0)) return 'Add the top-up a week.';
        if (!(num(topUpWeeks) > 0) || num(topUpWeeks) > 78) return 'Add how many weeks the top-up lasts.';
        change.topUp = { weekly: num(topUpWeekly), weeks: Math.round(num(topUpWeeks)) };
      }
      if (returning) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(returnDate)) return 'Add the first paycheque back, or untick going back.';
        if (returnDate <= day) return 'The first paycheque back comes after the last one before the leave.';
        change.returnDate = returnDate;
      }
      return change;
    }
    if (!Number.isFinite(num(severance)) || num(severance) < 0) return 'Severance must be 0 or more.';
    const change: IncomeChange = { id, kind, date: day, reason, ...(num(severance) > 0 ? { severance: num(severance) } : {}) };
    if (eiOn) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(eiStart)) return 'Add the date of the first EI payment.';
      if (eiStart <= day) return 'The first EI payment comes after the last paycheque.';
      if (!(num(eiWeeks) > 0) || num(eiWeeks) > 52) return 'Add how many weeks of EI (up to 52).';
      if (!(num(eiWeekly) > 0)) return 'Add the EI amount a week.';
      change.ei = { start: eiStart, weeks: Math.round(num(eiWeeks)), weekly: num(eiWeekly) };
    }
    return change;
  }, [kind, day, working, salary, frequency, preTax, afterTax, employer, role, severance, reason, eiOn, eiStart, eiWeeks, eiWeekly, id,
    birthParent, matWeeks, matWeekly, parOption, parWeeks, parWeekly, topUpOn, topUpWeekly, topUpWeeks, returning, returnDate]);

  const valid = typeof draft === 'object' ? draft : null;

  // The person's months, and next payments, with the change
  const preview = useMemo(() => {
    if (!valid) return null;
    const withChange = { ...source, changes: [...(source.changes ?? []), valid] };
    const year = +valid.date.slice(0, 4);
    const all = [...paychequesInYear(withChange, year), ...paychequesInYear(withChange, year + 1)];
    const ours = (c: { sourceId: string }) => c.sourceId === valid.id || c.sourceId === `${valid.id}:return`;
    const after = all.filter((c) => c.date >= valid.date && ours(c)).slice(0, valid.kind === 'leave' ? 6 : 4);
    const firstBack = valid.kind === 'leave' ? all.find((c) => c.sourceId === `${valid.id}:return`) : undefined;
    const lastBefore = [...paychequesInYear(source, year - 1), ...paychequesInYear(source, year)]
      .filter((c) => c.kind === 'pay' && (valid.kind === 'ended' || valid.kind === 'leave' ? c.date <= valid.date : c.date < valid.date)).at(-1);
    const month = valid.date.slice(0, 7);
    const nextMonths = [0, 1, 2].map((i) => {
      const d = new Date(+month.slice(0, 4), +month.slice(5, 7) - 1 + i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      return { key, was: incomeInMonth(source, key), now: incomeInMonth(withChange, key) };
    });
    return { after, lastBefore, nextMonths, firstBack };
  }, [valid, source]);

  const pickKind = (k: Kind) => {
    setKind(k);
    setError('');
    if (k === 'raise' && working && !salary) setSalary(String(Math.round(segmentSalary(working))));
    if (k === 'ended') {
      if (!eiWeekly && working && day) setEiWeekly(String(eiWeeklyEstimate(segmentSalary(working), +day.slice(0, 4))));
    }
  };

  const save = async () => {
    if (typeof draft === 'string') { setError(draft); return; }
    setBusy(true); setError('');
    try {
      const who = auth.currentUser ? auth.currentUser.uid : undefined;
      const change: IncomeChange = initial
        ? { ...draft, ...(initial.createdAt ? { createdAt: initial.createdAt } : {}), ...(initial.createdBy ? { createdBy: initial.createdBy } : {}) }
        : { ...draft, createdAt: new Date().toISOString(), ...(who ? { createdBy: who } : {}) };
      await updateDoc(doc(db, 'households', householdId, 'incomeSources', source.id), {
        changes: sortChanges([...(source.changes ?? []), change]),
      });
      onSaved();
      onClose();
    } catch (err) {
      console.error('Save income change failed:', err);
      setError('Couldn’t save it. Try again.');
    } finally { setBusy(false); }
  };

  const periods = kind === 'job' && frequency ? PAY_PERIODS[frequency] : working ? PAY_PERIODS[working.frequency] : 0;

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      title={`${initial ? 'Edit: ' : ''}${kind && (initial || initialKind) ? TITLES[kind] : 'Record a change'} · ${full.person}`}
      description="Counts from its date on. Earlier months keep what was earned then; a date in the future counts once it comes."
      panelClassName="paystub-upload"
      closeOnBackdropClick={!busy}
    >
      <ModalBodyPanel>
        <div className="edit-card-panel-fields">
          {!initial && !initialKind && <fieldset className="paystub-frequency">
            <legend className="edit-card-field-label">What changed?</legend>
            {KINDS.map((k) => (
              <label key={k.kind} className="expense-choice">
                <input type="radio" name="change-kind" checked={kind === k.kind} onChange={() => pickKind(k.kind)} />
                <span>{k.label} <span className="paystub-muted">({k.hint})</span></span>
              </label>
            ))}
          </fieldset>}

          {kind && (
            <label className="edit-card-field">
              <span className="edit-card-field-label">{kind === 'ended' || kind === 'leave' ? 'Last paycheque' : 'First paycheque at the new pay'}</span>
              <input type="date" className="household-input" value={date} onChange={(e) => setDate(e.target.value)} />
              {working && kind !== 'job' && (
                <span className="edit-card-field-hint">
                  Before this: {FREQUENCY_LABELS[working.frequency].toLowerCase()}{working.employerName ? ` at ${working.employerName}` : ''}, {payMoney(Math.round(segmentSalary(working)))} a year.
                </span>
              )}
            </label>
          )}

          {kind === 'raise' && (
            <label className="edit-card-field">
              <span className="edit-card-field-label">New yearly pay, before deductions</span>
              <input type="number" inputMode="decimal" min="0" step="100" className="household-input money" value={salary} onChange={(e) => setSalary(e.target.value)} />
              <span className="edit-card-field-hint">Paid hourly? Hourly rate × hours a week × 52. A pension taken as a share of pay grows with it.</span>
            </label>
          )}
          {kind === 'raise' && (
            <label className="edit-card-field">
              <span className="edit-card-field-label">New role <span className="paystub-muted">(optional, for a promotion)</span></span>
              <input type="text" className="household-input" maxLength={80} placeholder={working?.roleName ? `Now: ${working.roleName}` : 'e.g. Senior Developer'} value={role} onChange={(e) => setRole(e.target.value)} />
            </label>
          )}

          {kind === 'job' && (
            <>
              <label className="edit-card-field">
                <span className="edit-card-field-label">Employer</span>
                <input type="text" className="household-input" value={employer} onChange={(e) => setEmployer(e.target.value)} />
              </label>
              <label className="edit-card-field">
                <span className="edit-card-field-label">Role <span className="paystub-muted">(optional)</span></span>
                <input type="text" className="household-input" maxLength={80} placeholder="e.g. Senior Developer" value={role} onChange={(e) => setRole(e.target.value)} />
              </label>
              <fieldset className="paystub-frequency">
                <legend className="edit-card-field-label">How often does it pay?</legend>
                {(Object.keys(FREQUENCY_LABELS) as PayFrequency[]).map((f) => (
                  <label key={f} className="expense-choice">
                    <input type="radio" name="job-frequency" checked={frequency === f} onChange={() => setFrequency(f)} />
                    <span>{FREQUENCY_LABELS[f]}</span>
                  </label>
                ))}
              </fieldset>
              <div className="paystub-grid">
                <label className="edit-card-field">
                  <span className="edit-card-field-label">Yearly pay, before deductions</span>
                  <input type="number" inputMode="decimal" min="0" step="100" className="household-input money" value={salary} onChange={(e) => setSalary(e.target.value)} />
                </label>
                <label className="edit-card-field">
                  <span className="edit-card-field-label">Before-tax deductions a paycheque</span>
                  <input type="number" inputMode="decimal" min="0" step="0.01" className="household-input money" placeholder="0" value={preTax} onChange={(e) => setPreTax(e.target.value)} />
                  <span className="edit-card-field-hint">Pension, group RRSP, union dues</span>
                </label>
                <label className="edit-card-field">
                  <span className="edit-card-field-label">Other deductions a paycheque</span>
                  <input type="number" inputMode="decimal" min="0" step="0.01" className="household-input money" placeholder="0" value={afterTax} onChange={(e) => setAfterTax(e.target.value)} />
                  <span className="edit-card-field-hint">Benefits, parking...</span>
                </label>
              </div>
              <p className="edit-card-field-hint">
                CPP and EI start again from zero at a new employer. Anything paid over the year’s maximum comes back when you file your taxes.
                Upload a paystub from the new job when you get one: it replaces these estimates from its date.
              </p>
            </>
          )}

          {kind === 'leave' && (
            <>
              <fieldset className="paystub-frequency">
                <legend className="edit-card-field-label">Who’s on leave?</legend>
                <label className="expense-choice">
                  <input type="radio" name="leave-parent" checked={birthParent} onChange={() => setBirthParent(true)} />
                  <span>The birth parent <span className="paystub-muted">(maternity, then parental)</span></span>
                </label>
                <label className="expense-choice">
                  <input type="radio" name="leave-parent" checked={!birthParent} onChange={() => setBirthParent(false)} />
                  <span>The other parent, or adopting <span className="paystub-muted">(parental only)</span></span>
                </label>
              </fieldset>
              <fieldset className="paystub-frequency">
                <legend className="edit-card-field-label">Parental benefits</legend>
                {(['standard', 'extended'] as const).map((o) => (
                  <label key={o} className="expense-choice">
                    <input
                      type="radio" name="leave-option" checked={parOption === o}
                      onChange={() => { setParOption(o); setParWeeks(String(PARENTAL_ONE_PARENT[o])); setParWeeklyTyped(''); }}
                    />
                    <span>
                      {o === 'standard' ? 'Standard' : 'Extended'}{' '}
                      <span className="paystub-muted">({o === 'standard' ? '55% of pay, up to 12 months off' : '33% of pay, up to 18 months off'})</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <div className="paystub-grid">
                <label className="edit-card-field">
                  <span className="edit-card-field-label">First EI payment</span>
                  <input type="date" className="household-input" value={eiStart} onChange={(e) => setEiStartTyped(e.target.value)} />
                  <span className="edit-card-field-hint">Usually about 4 weeks after the last paycheque</span>
                </label>
                {birthParent && (
                  <>
                    <label className="edit-card-field">
                      <span className="edit-card-field-label">Maternity weeks</span>
                      <input type="number" inputMode="numeric" min="0" max={MATERNITY_MAX_WEEKS} step="1" className="household-input" value={matWeeks} onChange={(e) => setMatWeeks(e.target.value)} />
                      <span className="edit-card-field-hint">Up to {MATERNITY_MAX_WEEKS}, paid first</span>
                    </label>
                    <label className="edit-card-field">
                      <span className="edit-card-field-label">Maternity a week, before tax</span>
                      <input type="number" inputMode="decimal" min="0" step="1" className="household-input money" value={matWeekly} onChange={(e) => setMatWeeklyTyped(e.target.value)} />
                      <span className="edit-card-field-hint">Estimated at 55% of pay, up to the year’s maximum</span>
                    </label>
                  </>
                )}
                <label className="edit-card-field">
                  <span className="edit-card-field-label">Parental weeks</span>
                  <input type="number" inputMode="numeric" min="0" max={PARENTAL_MAX_WEEKS[parOption]} step="1" className="household-input" value={parWeeks} onChange={(e) => setParWeeks(e.target.value)} />
                  <span className="edit-card-field-hint">
                    Up to {PARENTAL_ONE_PARENT[parOption]} for one parent, {PARENTAL_MAX_WEEKS[parOption]} when shared
                  </span>
                </label>
                <label className="edit-card-field">
                  <span className="edit-card-field-label">Parental a week, before tax</span>
                  <input type="number" inputMode="decimal" min="0" step="1" className="household-input money" value={parWeekly} onChange={(e) => setParWeeklyTyped(e.target.value)} />
                  <span className="edit-card-field-hint">Estimated at {parOption === 'standard' ? '55' : '33'}% of pay, up to the year’s maximum</span>
                </label>
              </div>
              <p className="edit-card-field-hint">Use the amounts on the Service Canada letter once it comes. Benefits come every two weeks, with tax taken off.</p>
              <label className="expense-choice">
                <input type="checkbox" checked={topUpOn} onChange={(e) => setTopUpOn(e.target.checked)} />
                <span>The employer tops up EI</span>
              </label>
              {topUpOn && (
                <div className="paystub-grid">
                  <label className="edit-card-field">
                    <span className="edit-card-field-label">Top-up a week, before tax</span>
                    <input type="number" inputMode="decimal" min="0" step="1" className="household-input money" value={topUpWeekly} onChange={(e) => setTopUpWeekly(e.target.value)} />
                    <span className="edit-card-field-hint">What the employer adds on top of EI</span>
                  </label>
                  <label className="edit-card-field">
                    <span className="edit-card-field-label">For how many weeks</span>
                    <input type="number" inputMode="numeric" min="1" max="78" step="1" className="household-input" value={topUpWeeks} onChange={(e) => setTopUpWeeks(e.target.value)} />
                    <span className="edit-card-field-hint">Paid on the usual paydays</span>
                  </label>
                </div>
              )}
              <label className="expense-choice">
                <input type="checkbox" checked={returning} onChange={(e) => setReturning(e.target.checked)} />
                <span>Going back to the same job, at the same pay</span>
              </label>
              {returning && (
                <label className="edit-card-field">
                  <span className="edit-card-field-label">First paycheque back</span>
                  <input type="date" className="household-input" value={returnDate} onChange={(e) => setReturnTyped(e.target.value)} />
                  <span className="edit-card-field-hint">
                    {returnTyped ? 'EI stops from this date.' : 'The first payday after the benefit weeks. Change it if you know the date.'} A raise or a new job can be added after.
                  </span>
                </label>
              )}
            </>
          )}

          {kind === 'ended' && (
            <>
              <label className="edit-card-field">
                <span className="edit-card-field-label">Why</span>
                <select className="household-input" value={reason} onChange={(e) => setReason(e.target.value as NonNullable<IncomeChange['reason']>)}>
                  {Object.entries(ENDED_REASONS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </select>
              </label>
              <label className="edit-card-field">
                <span className="edit-card-field-label">Severance or other lump sum, before tax</span>
                <input type="number" inputMode="decimal" min="0" step="0.01" className="household-input money" placeholder="0" value={severance} onChange={(e) => setSeverance(e.target.value)} />
                <span className="edit-card-field-hint">Paid with the last paycheque. Tax is withheld at 10%, 20% or 30% depending on the amount.</span>
              </label>
              <label className="expense-choice">
                <input type="checkbox" checked={eiOn} onChange={(e) => setEiOn(e.target.checked)} />
                <span>Employment Insurance (EI) benefits</span>
              </label>
              {eiOn && (
                <div className="paystub-grid">
                  <label className="edit-card-field">
                    <span className="edit-card-field-label">First payment</span>
                    <input type="date" className="household-input" value={eiStart} onChange={(e) => setEiStartTyped(e.target.value)} />
                    <span className="edit-card-field-hint">Usually about 4 weeks after applying</span>
                  </label>
                  <label className="edit-card-field">
                    <span className="edit-card-field-label">Weeks of benefits</span>
                    <input type="number" inputMode="numeric" min="1" max="52" step="1" className="household-input" value={eiWeeks} onChange={(e) => setEiWeeks(e.target.value)} />
                    <span className="edit-card-field-hint">On the Service Canada letter: usually 14 to 45</span>
                  </label>
                  <label className="edit-card-field">
                    <span className="edit-card-field-label">A week, before tax</span>
                    <input type="number" inputMode="decimal" min="0" step="1" className="household-input money" value={eiWeekly} onChange={(e) => setEiWeekly(e.target.value)} />
                    <span className="edit-card-field-hint">Estimated at 55% of pay, up to the year’s maximum</span>
                  </label>
                </div>
              )}
            </>
          )}

          {valid && preview && (
            <section className="paystub-section">
              <h3 className="edit-card-field-label">What changes</h3>
              <p className="paystub-muted">{changeText(valid)}</p>
              <table className="paystub-cheques">
                <tbody>
                  {preview.lastBefore && (
                    <tr><td>{payDay(preview.lastBefore.date)} ({kind === 'ended' || kind === 'leave' ? 'last paycheque' : 'before'})</td><td className="money">{payMoney(preview.lastBefore.net)}</td></tr>
                  )}
                  {preview.after.map((c) => (
                    <tr key={`${c.date}-${c.kind}`}>
                      <td>{payDay(c.date)}{c.kind === 'severance' ? ' severance' : c.kind === 'ei' ? ' EI' : c.kind === 'topUp' ? ' top-up' : c.sourceId.endsWith(':return') ? ' back at work' : ''}</td>
                      <td className="money">{payMoney(c.net)}</td>
                    </tr>
                  ))}
                  {preview.firstBack && !preview.after.includes(preview.firstBack) && (
                    <tr><td>{payDay(preview.firstBack.date)} back at work</td><td className="money">{payMoney(preview.firstBack.net)}</td></tr>
                  )}
                  {(kind === 'ended' || kind === 'leave') && preview.after.length === 0 && <tr><td colSpan={2}>No more paycheques after the last one</td></tr>}
                </tbody>
              </table>
              <ul className="paystub-changes">
                {preview.nextMonths.map((m) => (
                  <li key={m.key}>
                    {monthLabel(m.key)}: <span className="money">{payMoney(m.now)}</span>
                    {Math.abs(m.now - m.was) >= 1 && <> (was <span className="money">{payMoney(m.was)}</span>)</>}
                  </li>
                ))}
              </ul>
              {periods > 0 && kind !== 'ended' && kind !== 'leave' && <p className="edit-card-field-hint">Take-home is worked out with the CRA’s payroll formula for Ontario.</p>}
            </section>
          )}
        </div>
      </ModalBodyPanel>
      <div className="edit-card-panel-actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-save" onClick={() => void save()} disabled={busy || !valid}>
          {busy ? 'Saving…' : initial ? 'Save' : 'Add to history'}
        </button>
      </div>
      {(error || (kind && typeof draft === 'string')) && (
        <p className="login-error household-inline-error edit-card-panel-error">{error || (draft as string)}</p>
      )}
    </Modal>
  );
}
