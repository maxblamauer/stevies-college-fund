import { useState } from 'react';
import { isPayment } from '../../lib/payments';
import { useDropzone } from 'react-dropzone';
import { collection, doc, getDocs, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../../firebase';
import type { ParsedTransaction, TotalsCheck } from '../../lib/parser';
import { readStatement } from '../../lib/readStatement';
import type { CategoryMapping } from '../../lib/categorize';
import { recheckStatement, type Recheck, type SavedLine } from '../../lib/recheck';
import { transactionsOfStatements } from '../../lib/batchWrites';
import type { CardProfile } from '../../types';
import { useDialogs } from '../../components/ui/dialogContext';
import { Modal, ModalBodyPanel } from '../../components/ui/Modal';
import { StevieLoader } from '../../components/ui/StevieLoader';

interface Props {
  householdId: string;
  statement: { id: string; statementDate: string; filename: string; cardProfileId?: string } | null;
  profile?: CardProfile;
  onClose: () => void;
  /** Something changed: refresh what's shown */
  onChanged: () => void;
}

type State =
  | { step: 'pick' }
  | { step: 'reading' }
  | { step: 'review'; result: Recheck<ParsedTransaction>; check: TotalsCheck; endings?: Record<string, string>; byClaude: boolean; unchecked: boolean; labels?: { purchases?: string; credits?: string } }
  | { step: 'saving' }
  | { step: 'done'; text: string }
  | { step: 'error'; text: string };

const money = (n: number) => n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Read an uploaded statement's PDF again and fix what the parser got wrong before, keeping every edit */
export function RecheckStatement({ householdId, statement, profile, onClose, onChanged }: Props) {
  const dialogs = useDialogs();
  const [state, setState] = useState<State>({ step: 'pick' });
  const [removeExtra, setRemoveExtra] = useState(false);

  const close = () => {
    if (state.step === 'reading' || state.step === 'saving') return;
    setState({ step: 'pick' });
    setRemoveExtra(false);
    onClose();
  };

  const read = async (file: File) => {
    if (!statement) return;
    setState({ step: 'reading' });
    try {
      const mappingsSnap = await getDocs(collection(db, 'households', householdId, 'categoryMappings'));
      const mappings = mappingsSnap.docs.map((d) => d.data() as CategoryMapping);
      const read = await readStatement(new Uint8Array(await file.arrayBuffer()), mappings, profile);
      const parsed = read.parsed;
      if (parsed.statementDate !== statement.statementDate) {
        setState({ step: 'error', text: 'That PDF is for a different statement. Pick the one this statement was uploaded from.' });
        return;
      }
      const savedDocs = await transactionsOfStatements(db, householdId, [statement.id]);
      const saved: SavedLine[] = savedDocs.filter((d) => !isPayment(d.data())).map((d) => {
        const t = d.data();
        return { id: d.id, transDate: t.transDate, postingDate: t.postingDate ?? t.transDate, description: t.description ?? '', amount: t.amount, isCredit: !!t.isCredit };
      });
      setState({ step: 'review', result: recheckStatement(saved, parsed.transactions.filter((t) => !isPayment(t))), check: read.check, endings: parsed.cardEndings, byClaude: read.readBy === 'claude', unchecked: Boolean(read.unchecked), labels: read.learnedLabels });
    } catch (err) {
      console.error('Re-check failed:', err);
      setState({ step: 'error', text: 'Couldn’t read that PDF. Try again, or pick a different file.' });
    }
  };

  const apply = async () => {
    if (!statement || state.step !== 'review') return;
    const { result, endings, labels } = state;
    setState({ step: 'saving' });
    try {
      const txnCol = collection(db, 'households', householdId, 'transactions');
      const writes: ((b: ReturnType<typeof writeBatch>) => void)[] = [
        ...result.corrected.map((c) => (b: ReturnType<typeof writeBatch>) => b.update(doc(txnCol, c.id), {
          amount: c.to.amount, description: c.to.description, isCredit: c.to.isCredit, postingDate: c.to.postingDate,
        })),
        ...result.missing.map((t) => (b: ReturnType<typeof writeBatch>) => b.set(doc(txnCol), {
          statementId: statement.id,
          transDate: t.transDate,
          postingDate: t.postingDate,
          description: t.description,
          amount: t.amount,
          isCredit: t.isCredit,
          cardholder: t.cardholder,
          category: t.category,
          confirmed: t.confirmed,
          source: 'pdf',
          ...(statement.cardProfileId ? { cardProfileId: statement.cardProfileId } : {}),
        })),
        ...(removeExtra ? result.extra.map((t) => (b: ReturnType<typeof writeBatch>) => b.delete(doc(txnCol, t.id))) : []),
      ];
      for (let i = 0; i < writes.length; i += 450) {
        const batch = writeBatch(db);
        writes.slice(i, i + 450).forEach((w) => w(batch));
        await batch.commit();
      }
      // This card's totals wording, so the app's own reading can check it next time
      if (profile?.id && labels && !profile.totalsLabels) {
        await updateDoc(doc(db, 'households', householdId, 'cardProfiles', profile.id), { totalsLabels: labels }).catch(() => undefined);
      }
      // Whose card each ending is, if the statement prints it and it isn't set yet
      if (profile?.id && endings) {
        const fresh = Object.entries(endings).filter(([e]) => !(e in (profile.alertEndings ?? {})));
        if (fresh.length) {
          await updateDoc(doc(db, 'households', householdId, 'cardProfiles', profile.id),
            Object.fromEntries(fresh.map(([e, name]) => [`alertEndings.${e}`, name]))).catch(() => undefined);
        }
      }
      const parts = [
        result.corrected.length ? `corrected ${plural(result.corrected.length, 'line')}` : '',
        result.missing.length ? `added ${plural(result.missing.length, 'missing line')}` : '',
        removeExtra && result.extra.length ? `removed ${result.extra.length}` : '',
      ].filter(Boolean);
      setState({ step: 'done', text: parts.length ? `Done: ${parts.join(', ')}. Your categories and reimbursements are untouched.` : 'Nothing needed changing.' });
      if (parts.length) onChanged();
      dialogs.notify(parts.length ? 'Statement re-checked and fixed' : 'Statement re-checked: nothing to fix');
    } catch (err) {
      console.error('Re-check save failed:', err);
      setState({ step: 'error', text: 'Couldn’t save the changes. Nothing was changed; try again.' });
    }
  };

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: (files) => { if (files[0]) read(files[0]); },
    accept: { 'application/pdf': ['.pdf'] },
    maxFiles: 1,
    disabled: state.step === 'reading' || state.step === 'saving',
  });

  const review = state.step === 'review' ? state : null;
  const changes = review ? review.result.corrected.length + review.result.missing.length + (removeExtra ? review.result.extra.length : 0) : 0;

  return (
    <Modal
      open={!!statement}
      onClose={close}
      title="Re-check statement"
      description={statement ? `Read ${statement.filename} again and fix anything that was missed or read wrong. Your categories, reimbursements and other edits stay.` : ''}
    >
      <ModalBodyPanel>
        {(state.step === 'pick' || state.step === 'error') && (
          <div {...getRootProps()} className={`dropzone ${isDragActive ? 'active' : ''}`}>
            <input {...getInputProps()} />
            <div className="dropzone-content">
              {state.step === 'error' && <p className="error-text">{state.text}</p>}
              <p>{isDragActive ? 'Drop the PDF here...' : 'Drop this statement’s PDF here, or click to pick it'}</p>
            </div>
          </div>
        )}
        {(state.step === 'reading' || state.step === 'saving') && (
          <div className="dropzone-content">
            <StevieLoader size="sm" label={state.step === 'reading' ? 'Reading the statement…' : 'Saving…'} />
          </div>
        )}
        {review && (
          <ul className="recon-summary recheck-summary">
            {!review.check.ok && (
              <li><span className="recon-mark" aria-hidden="true">!</span><span>Even now this doesn’t add up to the statement’s totals, so some lines may still be missing. Check them against the PDF in Transactions.</span></li>
            )}
            {review.unchecked && (
              <li><span className="recon-mark" aria-hidden="true">!</span><span>Couldn’t find the statement’s totals to check these against, so look them over against the PDF.</span></li>
            )}
            {review.byClaude && (
              <li><span className="recon-mark" aria-hidden="true">{'\u2726'}</span><span>Read by Claude, because the usual reading couldn’t check itself</span></li>
            )}
            <li><span className="recon-mark" aria-hidden="true">{'\u2713'}</span><span>{plural(review.result.same, 'line')} already right</span></li>
            {review.result.corrected.length > 0 && (
              <li>
                <span className="recon-mark" aria-hidden="true">~</span>
                <span>
                  {plural(review.result.corrected.length, 'line')} to correct
                  <span className="recon-detail money">
                    {review.result.corrected.slice(0, 5).map((c) => `${c.to.description}: ${money(c.from.amount)} \u2192 ${money(c.to.amount)}`).join(' \u00b7 ')}
                    {review.result.corrected.length > 5 ? ` and ${review.result.corrected.length - 5} more` : ''}
                  </span>
                </span>
              </li>
            )}
            {review.result.missing.length > 0 && (
              <li>
                <span className="recon-mark" aria-hidden="true">+</span>
                <span>
                  {plural(review.result.missing.length, 'missing line')} to add (<span className="money">{money(review.result.missing.reduce((s, t) => s + (t.isCredit ? -t.amount : t.amount), 0))}</span>)
                  <span className="recon-detail money">
                    {review.result.missing.slice(0, 5).map((t) => `${t.description}: ${money(t.amount)}${t.isCredit ? ' credit' : ''}`).join(' \u00b7 ')}
                    {review.result.missing.length > 5 ? ` and ${review.result.missing.length - 5} more` : ''}
                  </span>
                </span>
              </li>
            )}
            {review.result.extra.length > 0 && (
              <li>
                <span className="recon-mark" aria-hidden="true">?</span>
                <span>
                  {plural(review.result.extra.length, 'saved line')} not on the statement (added by hand, or read wrong before)
                  <span className="recon-detail money">
                    {review.result.extra.slice(0, 5).map((t) => `${t.description}: ${money(t.amount)}`).join(' \u00b7 ')}
                  </span>
                  <label className="recheck-remove">
                    <input type="checkbox" checked={removeExtra} onChange={(e) => setRemoveExtra(e.target.checked)} />
                    Remove {review.result.extra.length === 1 ? 'it' : 'them'}
                  </label>
                </span>
              </li>
            )}
          </ul>
        )}
        {state.step === 'done' && <p className="recheck-done">{state.text}</p>}
      </ModalBodyPanel>
      <div className="edit-card-panel-actions">
        {review ? (
          <>
            <button type="button" className="btn" onClick={close}>Cancel</button>
            <button type="button" className="btn btn-save" onClick={changes ? apply : close}>
              {changes ? `Apply ${plural(changes, 'change')}` : 'Done'}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-save" onClick={close} disabled={state.step === 'reading' || state.step === 'saving'}>
            {state.step === 'done' ? 'Done' : 'Cancel'}
          </button>
        )}
      </div>
    </Modal>
  );
}
