import { DemoLockField, LockedButton, LockedValue } from '../../components/ui/Locked';
import { DEMO_LOCK, ROLE_LOCK } from '../../lib/locks';
import { useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { Modal } from '../../components/ui/Modal';
import { useDialogs } from '../../components/ui/dialogContext';
import { summaryErrorText } from './shared';
import { collection, doc, onSnapshot, updateDoc } from 'firebase/firestore';
import { auth, db, functions } from '../../firebase';
import { DEFAULT_LARGE_PURCHASE, wantsEmail, type EmailKind } from '../../lib/emailPrefs';
import { SectionHead } from '../../components/ui/SectionHead';
import { StevieLoader } from '../../components/ui/StevieLoader';

interface Member { id: string; name: string; emails?: Record<string, boolean> }

interface EmailRow { kind: EmailKind; name: string; what: string }

/** Three short lists: the regular ones, the ones about your income, bills and budget, and the ones that need card alerts */
const SECTIONS: { title: string; needsAlerts?: boolean; rows: EmailRow[] }[] = [
  {
    title: 'Summaries',
    rows: [
      { kind: 'summary', name: 'Monthly summary', what: 'Where the month went. After its last statement.' },
      { kind: 'weekly', name: 'Weekly check-in', what: 'Sundays: the week’s spending and your pace.' },
      { kind: 'yearReview', name: 'Year in review', what: 'Once a year, after December’s statements.' },
    ],
  },
  {
    title: 'Heads-ups',
    rows: [
      { kind: 'budget', name: 'Budget warnings', what: 'At 80% of a budget, and when it goes over.' },
      { kind: 'subscriptions', name: 'Monthly charge changes', what: 'New, pricier or stopped, after each statement.' },
      { kind: 'reimbursements', name: 'Money owed back', what: 'Mondays: purchases waiting two weeks or more.' },
    ],
  },
  {
    title: 'From card alerts',
    needsAlerts: true,
    rows: [
      { kind: 'largePurchase', name: 'Large purchase', what: 'Right after a purchase over' },
      { kind: 'statementEnded', name: 'Statement ended', what: 'How many purchases still need a look.' },
      { kind: 'alertsStopped', name: 'Alerts stopped', what: 'If none arrive for 5 days.' },
    ],
  },
];

const firstName = (m: Member) => (m.name || 'Someone').split(' ')[0];

/**
 * Settings › Emails: each person picks their own. You see who gets each one, and change only yours
 * (the database rules enforce that too).
 */
export function EmailSettings({ householdId, canSetUp = true, onOpenCards }: { householdId: string; canSetUp?: boolean; onOpenCards: () => void }) {
  const me = auth.currentUser?.uid;
  const dialogs = useDialogs();
  const [test, setTest] = useState<{ state: 'idle' | 'sending' | 'sent' | 'error'; message?: string }>({ state: 'idle' });
  const [preview, setPreview] = useState<{ row?: EmailRow; data?: { subject: string; html: string; example: boolean }; error?: string }>({});
  const openPreview = async (row: EmailRow) => {
    setTest({ state: 'idle' });
    setPreview({ row });
    try {
      const call = httpsCallable<{ kind: EmailKind }, { subject: string; html: string; example: boolean }>(functions, 'emailPreview');
      const { data } = await call({ kind: row.kind });
      setPreview((p) => (p.row?.kind === row.kind ? { row, data } : p));
    } catch (err) {
      setPreview((p) => (p.row?.kind === row.kind ? { row, error: summaryErrorText(err) } : p));
    }
  };
  const closePreview = () => setPreview({});
  const sendTest = async () => {
    if (!preview.row) return;
    setTest({ state: 'sending' });
    try {
      const call = httpsCallable<{ kind: EmailKind }, { email: string }>(functions, 'sendEmailTest');
      const { data } = await call({ kind: preview.row.kind });
      setTest({ state: 'sent', message: `Sent to ${data.email}. It can take a minute to arrive.` });
      dialogs.notify('Test email sent');
    } catch (err) {
      setTest({ state: 'error', message: summaryErrorText(err) });
    }
  };
  const [members, setMembers] = useState<Member[]>([]);
  const [household, setHousehold] = useState<{ summaryEmail?: unknown; cycleReminder?: unknown; largePurchaseAmount?: unknown; alertsConnected?: boolean }>({});
  const [amountText, setAmountText] = useState('');

  useEffect(() => {
    const off1 = onSnapshot(collection(db, 'households', householdId, 'members'), (snap) => {
      setMembers(snap.docs.map((d) => ({ id: d.id, name: String(d.get('name') ?? ''), emails: d.get('emails') })));
    });
    const off2 = onSnapshot(doc(db, 'households', householdId), (snap) => {
      const data = snap.data() ?? {};
      setHousehold({ summaryEmail: data.summaryEmail, cycleReminder: data.cycleReminder, largePurchaseAmount: data.largePurchaseAmount, alertsConnected: Boolean(data.alerts?.connectedAt) });
    });
    return () => { off1(); off2(); };
  }, [householdId]);

  const threshold = typeof household.largePurchaseAmount === 'number' && household.largePurchaseAmount > 0
    ? household.largePurchaseAmount
    : DEFAULT_LARGE_PURCHASE;
  useEffect(() => { setAmountText(String(threshold)); }, [threshold]);

  const mine = members.find((m) => m.id === me);
  const setMine = async (kind: EmailKind, on: boolean) => {
    if (!me) return;
    try {
      await updateDoc(doc(db, 'households', householdId, 'members', me), { [`emails.${kind}`]: on });
      const name = SECTIONS.flatMap((x) => x.rows).find((r) => r.kind === kind)?.name ?? 'Email';
      dialogs.notify(`${name} ${on ? 'on' : 'off'} for you`);
    } catch (err) {
      console.error('Failed to save email choice:', err);
      dialogs.notify('Couldn’t save that. Try again.');
    }
  };
  const saveAmount = async () => {
    const n = Math.round(Number(amountText.replace(/[$,\s]/g, '')));
    if (!Number.isFinite(n) || n < 1) { setAmountText(String(threshold)); return; }
    if (n === threshold) return;
    try {
      await updateDoc(doc(db, 'households', householdId), { largePurchaseAmount: n });
      dialogs.notify(`Large purchase emails over $${n.toLocaleString('en-CA')}`);
    } catch (err) {
      console.error('Failed to save large purchase amount:', err);
      dialogs.notify('Couldn’t save that. Try again.');
      setAmountText(String(threshold));
    }
  };

  const others = members.filter((m) => m.id !== me);

  const row = (e: EmailRow) => {
    const on = wantsEmail(e.kind, mine?.emails, household);
    const alsoOn = others.filter((m) => wantsEmail(e.kind, m.emails, household)).map(firstName);
    return (
      <tr key={e.kind}>
        <td className="primary-cell">
          <strong>{e.name}</strong>
          <span className="email-what">
            {e.kind === 'largePurchase' ? (
              <span className="email-amount">
                {e.what}{' '}
                {(!canSetUp || DEMO_LOCK) && <LockedValue reason={!canSetUp ? ROLE_LOCK : DEMO_LOCK!.saving}><span className="sr-only">Set by an admin</span></LockedValue>}
                <span className="email-amount-field">
                  $<input
                    className="money"
                    type="text"
                    inputMode="numeric"
                    value={amountText}
                    onChange={(ev) => setAmountText(ev.target.value)}
                    // The amount is the household's: a user (lib/roles.ts) can't change it
                    readOnly={!canSetUp || !!DEMO_LOCK}
                    onBlur={saveAmount}
                    onKeyDown={(ev) => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur(); }}
                    aria-label="Large purchase amount"
                  />
                </span>
              </span>
            ) : e.what}
          </span>
          <span className="email-also">
            {others.length > 0 && <>{alsoOn.length ? `Also on for ${alsoOn.join(', ')}` : `Off for ${others.map(firstName).join(', ')}`}<span aria-hidden="true"> · </span></>}
            {DEMO_LOCK
              ? <LockedButton reason={DEMO_LOCK.emails} className="pay-link email-preview-link">Preview</LockedButton>
              : <button type="button" className="pay-link email-preview-link" onClick={() => void openPreview(e)}>Preview</button>}
          </span>
        </td>
        <td className="actions-cell">
          <div className="summary-email-actions">
            <DemoLockField><label className="fixed-expense-toggle" title={on ? 'On for you' : 'Off for you'}>
              <input type="checkbox" aria-label={`${e.name} email for you`} checked={on} disabled={!mine} onChange={(ev) => setMine(e.kind, ev.target.checked)} />
              <span className="fixed-expense-toggle-track" />
            </label></DemoLockField>
          </div>
        </td>
      </tr>
    );
  };

  return (
    <>
      <SectionHead title="Emails" hint="Each person picks their own. Your switch is on the right." />
      {SECTIONS.map((sec) => (
        <section key={sec.title} className="email-section">
          <h3 className="email-section-title">{sec.title}</h3>
          {sec.needsAlerts && !household.alertsConnected ? (
            <p className="hint email-section-off">
              {canSetUp
                ? <>Connect card alerts in <a href="#settings/cards" onClick={(ev) => { ev.preventDefault(); onOpenCards(); }}>Cards</a> to get these.</>
                : 'These come once card alerts are connected, in Settings › Cards. Ask an admin.'}
            </p>
          ) : (
            <div className="table-wrapper">
              <table className="data-table fixed-expenses-table email-settings-table">
                <tbody>{sec.rows.map(row)}</tbody>
              </table>
            </div>
          )}
        </section>
      ))}

      <Modal
        open={preview.row !== undefined}
        onClose={closePreview}
        title={preview.row?.name ?? ''}
        description={preview.data
          ? (preview.data.example ? `Example: ${preview.data.subject}. Made-up numbers; the real one uses yours.` : preview.data.subject)
          : 'Making the preview…'}
        panelClassName="modal-panel--summary-preview"
      >
        <div className="summary-preview-frame">
          {preview.data ? (
            <iframe title={`${preview.row?.name ?? 'Email'} preview`} sandbox="" srcDoc={preview.data.html} />
          ) : preview.error ? (
            <p className="summary-preview-message summary-preview-message--error">{preview.error}</p>
          ) : (
            <div className="summary-preview-message"><StevieLoader size="sm" label="Making the preview…" /></div>
          )}
        </div>
        <div className="summary-preview-footer">
          <span className={`summary-test-status summary-test-status--${test.state}`} role="status">
            {test.message ?? 'Only you get the test.'}
          </span>
          <div className="summary-preview-buttons">
            <button type="button" className="btn" onClick={closePreview}>Cancel</button>
            <button type="button" className="btn btn-save" disabled={test.state === 'sending' || !preview.data} onClick={sendTest}>
              {test.state === 'sending' ? 'Sending…' : 'Send me a test'}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
