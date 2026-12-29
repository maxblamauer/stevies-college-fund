import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, updateDoc } from 'firebase/firestore';
import { auth, db } from '../../firebase';
import { DEFAULT_LARGE_PURCHASE, wantsEmail, type EmailKind } from '../../lib/emailPrefs';

interface Member { id: string; name: string; emails?: Record<string, boolean> }

const EMAILS: { kind: EmailKind; name: string; what: string; needsAlerts?: boolean }[] = [
  { kind: 'summary', name: 'Monthly summary', what: 'Spending, how it compares and where it went. After each month’s last upload.' },
  { kind: 'weekly', name: 'Weekly check-in', what: 'Sundays: the week’s spending and your pace.' },
  { kind: 'budget', name: 'Budget warnings', what: 'When a budget reaches 80% or goes over.' },
  { kind: 'subscriptions', name: 'Monthly charge changes', what: 'New, pricier or stopped, after each statement.' },
  { kind: 'reimbursements', name: 'Money owed back', what: 'Mondays: purchases waiting two weeks or more.' },
  { kind: 'largePurchase', name: 'Large purchase', what: 'Right after a purchase over', needsAlerts: true },
  { kind: 'statementEnded', name: 'Statement period ended', what: 'How many purchases still need a look.', needsAlerts: true },
  { kind: 'alertsStopped', name: 'Alerts stopped', what: 'If no card alert arrives for 5 days.', needsAlerts: true },
];

const firstName = (m: Member) => (m.name || 'Someone').split(' ')[0];

/**
 * Settings › Household › Emails: each person picks their own. You see who gets each one, and change only yours
 * (the database rules enforce that too).
 */
export function EmailSettings({ householdId, onPreviewSummary }: {
  householdId: string;
  onPreviewSummary: () => void;
}) {
  const me = auth.currentUser?.uid;
  const [members, setMembers] = useState<Member[]>([]);
  const [household, setHousehold] = useState<{ summaryEmail?: unknown; cycleReminder?: unknown; largePurchaseAmount?: unknown; alertsConnected?: boolean }>({});
  const [amountText, setAmountText] = useState('');
  const [error, setError] = useState('');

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
    setError('');
    try {
      await updateDoc(doc(db, 'households', householdId, 'members', me), { [`emails.${kind}`]: on });
    } catch (err) {
      console.error('Failed to save email choice:', err);
      setError('Couldn’t save that. Try again.');
    }
  };
  const saveAmount = async () => {
    const n = Math.round(Number(amountText.replace(/[$,\s]/g, '')));
    if (!Number.isFinite(n) || n < 1) { setAmountText(String(threshold)); return; }
    if (n === threshold) return;
    try {
      await updateDoc(doc(db, 'households', householdId), { largePurchaseAmount: n });
    } catch (err) {
      console.error('Failed to save large purchase amount:', err);
      setError('Couldn’t save that. Try again.');
      setAmountText(String(threshold));
    }
  };

  const shown = EMAILS.filter((e) => !e.needsAlerts || household.alertsConnected);
  const others = members.filter((m) => m.id !== me);

  return (
    <>
      <h2 className="mappings-page-section-title">Emails</h2>
      <p className="hint">Each person picks their own.{error && <span className="email-settings-error"> {error}</span>}</p>
      <div className="table-wrapper">
        <table className="transactions-table fixed-expenses-table email-settings-table">
          <thead>
            <tr>
              <th>Email</th>
              <th>What it says</th>
              <th>You</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((e) => {
              const on = wantsEmail(e.kind, mine?.emails, household);
              const alsoOn = others.filter((m) => wantsEmail(e.kind, m.emails, household)).map(firstName);
              return (
                <tr key={e.kind}>
                  <td className="mapping-cell-primary"><strong>{e.name}</strong></td>
                  <td className="mapping-cell-meta">
                    {e.kind === 'largePurchase' ? (
                      <span className="email-amount">
                        {e.what}{' '}
                        <span className="email-amount-field">
                          $<input
                            type="text"
                            inputMode="numeric"
                            value={amountText}
                            onChange={(ev) => setAmountText(ev.target.value)}
                            onBlur={saveAmount}
                            onKeyDown={(ev) => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur(); }}
                            aria-label="Large purchase amount"
                          />
                        </span>
                        .
                      </span>
                    ) : e.what}
                    {others.length > 0 && (
                      <span className="email-also">{alsoOn.length ? `Also on for ${alsoOn.join(', ')}` : `Off for ${others.map(firstName).join(', ')}`}</span>
                    )}
                  </td>
                  <td className="mapping-cell-actions">
                    <div className="summary-email-actions">
                      {e.kind === 'summary' && (
                        <button type="button" className="btn btn-xs" onClick={onPreviewSummary}>Preview</button>
                      )}
                      <label className="fixed-expense-toggle" title={on ? 'On for you' : 'Off for you'}>
                        <input type="checkbox" aria-label={`${e.name} email for you`} checked={on} disabled={!mine} onChange={(ev) => setMine(e.kind, ev.target.checked)} />
                        <span className="fixed-expense-toggle-track" />
                      </label>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
