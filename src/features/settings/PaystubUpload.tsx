import { useMemo, useState, type ChangeEvent } from 'react';
import { addDoc, collection, doc, updateDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { Check, FileUp, TriangleAlert } from 'lucide-react';
import { auth, db, functions } from '../../firebase';
import { Modal, ModalBodyPanel } from '../../components/ui/Modal';
import type { IncomeSource } from '../../types';
import type { ReadPaystubResult } from '../../../functions/src/paystubReader';
import {
  FREQUENCY_LABELS, PAY_PERIODS, payChanges, paychequesInYear, sortStubs, type PayFrequency,
} from '../../../functions/src/payroll';
import { checkStub, formFromRead, payDay, payMoney, stubFromForm, type PaystubForm } from '../../lib/paystub';
import { StevieLoader } from '../../components/ui/StevieLoader';

const MAX_BYTES = 7 * 1024 * 1024;
const TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'] as const;
type FileType = (typeof TYPES)[number];

const EMPTY_FORM: PaystubForm = {
  payDate: '', employer: '', role: '', jobStart: '', gross: '', regularGross: '', taxableBenefits: '0', tax: '', cpp: '', cpp2: '0', ei: '',
  preTax: '0', afterTax: '0', net: '', ytdGross: '', ytdTaxableBenefits: '0', ytdCpp: '', ytdCpp2: '0', ytdEi: '',
};


function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => { const url = String(reader.result); resolve(url.slice(url.indexOf(',') + 1)); };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function errorText(err: unknown): string {
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
  const message = err instanceof Error ? err.message : '';
  if (['functions/permission-denied', 'functions/resource-exhausted', 'functions/failed-precondition', 'functions/invalid-argument', 'functions/unavailable'].includes(code)) {
    return message || 'Claude couldn’t read it. Try again later.';
  }
  return 'Couldn’t read that paystub. Try again, or type the amounts in.';
}

const FIELDS: { key: keyof PaystubForm; label: string; hint?: string }[][] = [
  [
    { key: 'gross', label: 'Gross pay', hint: 'Everything paid this cheque' },
    { key: 'regularGross', label: 'Regular pay', hint: 'Gross without overtime or bonuses; later cheques use this' },
    { key: 'taxableBenefits', label: 'Taxable benefits', hint: 'Not paid in cash, like employer-paid life insurance' },
    { key: 'tax', label: 'Income tax', hint: 'Federal and Ontario together' },
    { key: 'cpp', label: 'CPP' },
    { key: 'cpp2', label: 'CPP2' },
    { key: 'ei', label: 'EI' },
    { key: 'preTax', label: 'Before-tax deductions', hint: 'Pension, group RRSP, union dues' },
    { key: 'afterTax', label: 'Other deductions', hint: 'Benefits, parking...' },
    { key: 'net', label: 'Net pay' },
  ],
  [
    { key: 'ytdGross', label: 'Gross pay' },
    { key: 'ytdTaxableBenefits', label: 'Taxable benefits' },
    { key: 'ytdCpp', label: 'CPP' },
    { key: 'ytdCpp2', label: 'CPP2' },
    { key: 'ytdEi', label: 'EI' },
  ],
];

interface Props {
  open: boolean;
  onClose: () => void;
  householdId: string;
  incomeSources: (IncomeSource & { id: string })[];
  /** Upload for this person (from their row), or let the uploader pick */
  sourceId?: string | null;
  /** Names to offer: the household's members */
  people: string[];
  onSaved: () => void;
}

/**
 * Upload a paystub for someone in the household: asks how often they're paid, has Claude read the file
 * (which isn't kept), shows what was read to check and correct, and saves it on their income.
 */
export function PaystubUpload({ open, onClose, householdId, incomeSources, sourceId, people, onSaved }: Props) {
  const preset = incomeSources.find((s) => s.id === sourceId);
  const [person, setPerson] = useState(preset?.person ?? '');
  const [frequency, setFrequency] = useState<PayFrequency | ''>(preset?.paystubs?.length ? sortStubs(preset.paystubs).at(-1)!.frequency : '');
  const [file, setFile] = useState<File | null>(null);
  const [step, setStep] = useState<'pick' | 'review'>('pick');
  const [form, setForm] = useState<PaystubForm>(EMPTY_FORM);
  const [period, setPeriod] = useState<{ start: string; end: string } | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [id] = useState(() => crypto.randomUUID());

  const source = preset ?? incomeSources.find((s) => s.person.trim().toLowerCase() === person.trim().toLowerCase());
  // People who already have income first, then members who don't yet: "Sam Lee" is left out when "Sam" has income
  const names = useMemo(() => {
    const first = (n: string) => n.trim().toLowerCase().split(/\s+/)[0];
    const have = incomeSources.map((s) => s.person.trim()).filter(Boolean);
    const others = people.filter((n) => n.trim() && !have.some((h) => first(h) === first(n)));
    return Array.from(new Set([...have, ...others]));
  }, [incomeSources, people]);

  const stub = useMemo(
    () => (step === 'review' && frequency ? stubFromForm(form, frequency, { id }) : null),
    [step, form, frequency, id],
  );
  const valid = stub && typeof stub === 'object' ? stub : null;

  // Every paystub this person would have, and what they work out to from this one on
  const preview = useMemo(() => {
    if (!valid) return null;
    const others = (source?.paystubs ?? []).filter((s) => s.payDate !== valid.payDate);
    const all = { paystubs: [...others, valid], changes: source?.changes };
    const year = +valid.payDate.slice(0, 4);
    const cheques = [...paychequesInYear(all, year), ...paychequesInYear(all, year + 1)].filter((c) => c.date >= valid.payDate);
    const changes = payChanges(cheques).slice(0, 5);
    const nextYear = paychequesInYear(all, year + 1);
    return { all, upcoming: cheques.slice(1, 7), changes, year, nextYear: { count: nextYear.length, total: nextYear.reduce((s, c) => s + c.net, 0) } };
  }, [valid, source]);

  const checks = useMemo(() => (valid ? checkStub(valid, period) : []), [valid, period]);

  const pickFile = (f: File | undefined) => {
    setError('');
    if (!f) return;
    if (!TYPES.includes(f.type as FileType)) { setError('Upload a PDF, or a PNG, JPEG or WebP picture.'); return; }
    if (f.size > MAX_BYTES) { setError('That file is over 7 MB. Try a smaller PDF or a screenshot.'); return; }
    setFile(f);
  };

  const ready = person.trim() && frequency;

  const read = async () => {
    if (!ready) { setError(!person.trim() ? 'Whose paystub is it?' : 'How often are they paid?'); return; }
    if (!file) { setError('Choose the paystub file.'); return; }
    setBusy(true); setError('');
    try {
      const fileBase64 = await readFile(file);
      const call = httpsCallable<unknown, ReadPaystubResult>(functions, 'readPaystub', { timeout: 150_000 });
      const res = await call({ fileBase64, mediaType: file.type });
      setForm(formFromRead(res.data));
      setPeriod({ start: res.data.periodStart, end: res.data.periodEnd });
      setStep('review');
    } catch (err) {
      console.error('Paystub read failed:', err);
      setError(errorText(err));
    } finally { setBusy(false); }
  };

  const typeIn = () => {
    if (!ready) { setError(!person.trim() ? 'Whose paystub is it?' : 'How often are they paid?'); return; }
    setForm(EMPTY_FORM); setPeriod(undefined); setError(''); setStep('review');
  };

  const save = async () => {
    if (!frequency) return;
    const made = stubFromForm(form, frequency, {
      id, uploadedAt: new Date().toISOString(), ...(auth.currentUser ? { uploadedBy: auth.currentUser.uid } : {}),
    });
    if (typeof made === 'string') { setError(made); return; }
    setBusy(true); setError('');
    try {
      // A paystub for the same pay date replaces the old one
      // Replacing one keeps the job's start date, unless a new one was given
      const replaced = (source?.paystubs ?? []).find((s) => s.payDate === made.payDate);
      // Uploading the same paystub again keeps the start date and role given before, unless new ones were
      const kept = {
        ...made,
        ...(!made.jobStart && replaced?.jobStart ? { jobStart: replaced.jobStart } : {}),
        ...(!made.role && replaced?.role ? { role: replaced.role } : {}),
      };
      const paystubs = sortStubs([...(source?.paystubs ?? []).filter((s) => s.payDate !== made.payDate), kept]);
      if (source) {
        await updateDoc(doc(db, 'households', householdId, 'incomeSources', source.id), { paystubs });
      } else {
        // Someone new: their monthly amount is a typical month from this paystub, for any month before it
        const cheques = paychequesInYear({ paystubs }, +made.payDate.slice(0, 4) + 1).filter((c) => c.kind === 'pay');
        const amount = Math.round((cheques.reduce((s, c) => s + c.net, 0) / 12) * 100) / 100 || Math.round(made.net * PAY_PERIODS[frequency] / 12 * 100) / 100;
        await addDoc(collection(db, 'households', householdId, 'incomeSources'), { person: person.trim(), amount, earlier: [], paystubs });
      }
      onSaved();
      onClose();
    } catch (err) {
      console.error('Save paystub failed:', err);
      setError('Couldn’t save it. Try again.');
    } finally { setBusy(false); }
  };

  const set = (key: keyof PaystubForm) => (e: ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title={step === 'pick' ? 'Upload a paystub' : 'Check the paystub'}
      description={step === 'pick'
        ? 'Take-home pay is worked out from it, cheque by cheque: CPP and EI stop once they reach the year’s maximum, and start again in January. Only your household can see it, the file itself isn’t kept, and only the amounts are saved.'
        : 'Correct anything read wrong. Later paycheques are worked out from these amounts.'}
      panelClassName="paystub-upload"
      closeOnBackdropClick={!busy}
    >
      {step === 'pick' && busy ? (
        <ModalBodyPanel>
          <StevieLoader size="sm" label="Reading the paystub. This can take a minute." />
        </ModalBodyPanel>
      ) : step === 'pick' ? (
        <ModalBodyPanel>
          <div className="edit-card-panel-fields">
            <label className="edit-card-field">
              <span className="edit-card-field-label">Whose paystub</span>
              <input
                type="text"
                className="text-input"
                list="paystub-people"
                placeholder="e.g. Alex"
                value={person}
                disabled={Boolean(preset)}
                onChange={(e) => setPerson(e.target.value)}
              />
              <datalist id="paystub-people">{names.map((n) => <option key={n} value={n} />)}</datalist>
            </label>
            <fieldset className="paystub-frequency">
              <legend className="edit-card-field-label">How often are they paid?</legend>
              {(Object.keys(FREQUENCY_LABELS) as PayFrequency[]).map((f) => (
                <label key={f} className="expense-choice">
                  <input type="radio" name="pay-frequency" checked={frequency === f} onChange={() => setFrequency(f)} />
                  <span>{FREQUENCY_LABELS[f]} <span className="paystub-muted">({PAY_PERIODS[f]} paycheques a year)</span></span>
                </label>
              ))}
            </fieldset>
            <label className="paystub-drop">
              <FileUp size={18} aria-hidden="true" />
              <span>{file ? file.name : 'Choose the paystub: a PDF, or a picture of it'}</span>
              <input type="file" accept={TYPES.join(',')} className="sr-only" onChange={(e) => pickFile(e.target.files?.[0])} />
            </label>
          </div>
        </ModalBodyPanel>
      ) : null}
      {step === 'pick' ? (
          <div className="edit-card-panel-actions">
            <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="button" className="btn" onClick={typeIn} disabled={busy}>Type it in instead</button>
            <button type="button" className="btn btn-save" onClick={() => void read()} disabled={busy || !file}>
              {busy ? 'Reading…' : 'Read paystub'}
            </button>
          </div>
      ) : null}
      {step === 'review' ? (
        <ModalBodyPanel>
          <div className="edit-card-panel-fields">
            <p className="paystub-muted">{person.trim()} · {frequency && FREQUENCY_LABELS[frequency]}</p>
            <div className="paystub-grid">
              <label className="edit-card-field">
                <span className="edit-card-field-label">Pay date</span>
                <input type="date" className="text-input" value={form.payDate} onChange={set('payDate')} />
              </label>
              <label className="edit-card-field">
                <span className="edit-card-field-label">Employer</span>
                <input type="text" className="text-input" value={form.employer} onChange={set('employer')} />
              </label>
              <label className="edit-card-field">
                <span className="edit-card-field-label">Role <span className="paystub-muted">(optional)</span></span>
                <input type="text" className="text-input" placeholder="e.g. Senior Developer" maxLength={80} value={form.role} onChange={set('role')} />
              </label>
              <label className="edit-card-field">
                <span className="edit-card-field-label">Job started <span className="paystub-muted">(optional)</span></span>
                <input type="date" className="text-input" value={form.jobStart} max={form.payDate || undefined} onChange={set('jobStart')} />
                <span className="edit-card-field-hint">For an earlier job, or the first paystub from this one: pay from this date counts at this paystub’s pay.</span>
              </label>
            </div>
            {FIELDS.map((group, gi) => (
              <section key={gi} className="paystub-section">
                <h3 className="edit-card-field-label">{gi === 0 ? 'This paycheque' : 'Year to date (including this paycheque)'}</h3>
                <div className="paystub-grid">
                  {group.map((f) => (
                    <label key={f.key} className="edit-card-field">
                      <span className="edit-card-field-label">{f.label}</span>
                      <input type="number" inputMode="decimal" min="0" step="0.01" className="text-input money" value={form[f.key]} onChange={set(f.key)} />
                      {f.hint && <span className="edit-card-field-hint">{f.hint}</span>}
                    </label>
                  ))}
                </div>
              </section>
            ))}

            {checks.length > 0 && (
              <ul className="paystub-checks">
                {checks.map((c) => (
                  <li key={c.text} className={c.ok ? 'is-ok' : 'is-warn'}>
                    {c.ok ? <Check size={15} aria-hidden="true" /> : <TriangleAlert size={15} aria-hidden="true" />}
                    <span>{c.text}</span>
                  </li>
                ))}
              </ul>
            )}

            {preview && (
              <section className="paystub-section">
                <h3 className="edit-card-field-label">Next paycheques</h3>
                <table className="paystub-cheques">
                  <tbody>
                    {preview.upcoming.map((c) => (
                      <tr key={c.date}><td>{payDay(c.date)}</td><td className="money">{payMoney(c.net)}</td></tr>
                    ))}
                  </tbody>
                </table>
                {preview.changes.length > 0 && (
                  <ul className="paystub-changes">
                    {preview.changes.map((c) => (
                      <li key={c.date}>
                        From {payDay(c.date)}: <span className="money">{payMoney(c.to)}</span>{c.reasons.length > 0 && ` (${c.reasons.join(', ')})`}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="edit-card-field-hint">
                  {preview.year + 1}: {preview.nextYear.count} paycheques, <span className="money">{payMoney(preview.nextYear.total)}</span> take-home
                  (about <span className="money">{payMoney(preview.nextYear.total / 12)}</span> a month).
                </p>
              </section>
            )}
            {typeof stub === 'string' && !error && <p className="edit-card-field-hint">{stub}</p>}
          </div>
        </ModalBodyPanel>
      ) : null}
      {step === 'review' ? (
          <div className="edit-card-panel-actions">
            <button type="button" className="btn" onClick={() => { setStep('pick'); setError(''); }} disabled={busy}>Back</button>
            <button type="button" className="btn btn-save" onClick={() => void save()} disabled={busy}>
              {busy ? 'Saving…' : 'Save paystub'}
            </button>
          </div>
      ) : null}
      {error && <p className="login-error household-inline-error edit-card-panel-error">{error}</p>}
    </Modal>
  );
}
