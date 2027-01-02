import { DemoLock } from '../../components/ui/Locked';
import { useEffect, useMemo, useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { Check } from 'lucide-react';
import { db } from '../../firebase';
import { Modal } from '../../components/ui/Modal';
import { FilterSelect } from '../../components/ui/FilterSelect';
import { allCategories } from '../../lib/categoryGroups';
import { extractMerchantPattern } from '../../lib/categorize';
import { applyMappingToUnconfirmed, saveMerchantMapping } from '../../lib/merchantRules';
import { merchantNamer } from '../../lib/merchantNames';
import type { ReviewTxn } from '../../hooks/useToReview';
import stevieHappy from '../../assets/stevie-mood-happy.png';

interface Props {
  open: boolean;
  onClose: () => void;
  householdId: string;
  /** Every purchase still to confirm, newest first */
  items: ReviewTxn[];
  cardLabels: Map<string, string>;
  /** Purchases in closed years, which a new store category mustn't change */
  isLocked: (t: { statementId?: string; transDate?: string }) => boolean;
  /** Only this statement's, when opened from one */
  statementId?: string;
  /** After each save, so counts and charts catch up */
  onChanged: () => void;
}

function money(n: number, credit: boolean) {
  const s = n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });
  return credit ? `−${s}` : s;
}
function longDay(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
}

/**
 * Confirming purchases one at a time: what it was, who bought it and its category, with Confirm and
 * Skip. A new category is remembered for the store, like a change in Transactions.
 */
export function ReviewSheet({ open, onClose, householdId, items, cardLabels, isLocked, statementId, onChanged }: Props) {
  // The list is fixed when the window opens, so a save (which reloads items) doesn't move the queue
  const [queue, setQueue] = useState<ReviewTxn[]>([]);
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState(0);
  const [category, setCategory] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setQueue(items.filter((t) => !statementId || t.statementId === statementId));
    setIndex(0);
    setDone(0);
    setError('');
    // Only when it opens: later changes to items are our own saves
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, statementId]);

  const nameOf = useMemo(() => merchantNamer(queue), [queue]);
  const txn = queue[index];
  useEffect(() => { setCategory(txn?.category ?? ''); }, [txn]);

  const next = () => setIndex((i) => i + 1);

  const confirm = async () => {
    if (!txn || busy) return;
    setBusy(true);
    setError('');
    try {
      const changed = category !== txn.category;
      await updateDoc(doc(db, 'households', householdId, 'transactions', txn.id), { confirmed: true, ...(changed ? { category } : {}) });
      const pattern = extractMerchantPattern(txn.description);
      if (pattern) {
        await saveMerchantMapping(householdId, pattern, category, txn.cardProfileId);
        if (changed) {
          await applyMappingToUnconfirmed(householdId, pattern, category, isLocked);
          // Same store later in the queue: show the new category there too
          const p = pattern.toLowerCase();
          setQueue((q) => q.map((t, i) => (i > index && t.description.toLowerCase().includes(p) ? { ...t, category } : t)));
        }
      }
      setDone((n) => n + 1);
      next();
      onChanged();
    } catch (err) {
      console.error('Review save failed:', err);
      setError('Couldn’t save that. Try again.');
    } finally {
      setBusy(false);
    }
  };

  // Enter confirms, → skips (not while choosing a category)
  useEffect(() => {
    if (!open || !txn) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'SELECT') return;
      if (e.key === 'Enter') { e.preventDefault(); void confirm(); }
      if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const left = queue.length - index;
  const card = txn?.cardProfileId ? cardLabels.get(txn.cardProfileId) : undefined;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Review purchases"
      description={txn ? `${index + 1} of ${queue.length}` : undefined}
      panelClassName="review-sheet"
    >
      {txn ? (
        <div className="review-card">
          <div className="review-progress" aria-hidden="true">
            <span style={{ width: `${(index / Math.max(queue.length, 1)) * 100}%` }} />
          </div>
          <p className="review-amount money">{money(txn.amount, txn.isCredit)}</p>
          <p className="review-merchant">{nameOf(txn.description, txn.description)}</p>
          <p className="review-raw">{txn.description}</p>
          <p className="review-meta">
            {[longDay(txn.transDate), txn.cardholder.split(' ')[0], card].filter(Boolean).join(' · ')}
          </p>
          <label className="review-field">
            <span>Category</span>
            <FilterSelect
              className="filter-pill review-category"
              value={category}
              onChange={setCategory}
              options={Array.from(new Set([...allCategories(), txn.category]))
                .filter((c) => c !== 'Payment')
                .map((c) => ({ value: c, label: c }))}
            />
          </label>
          {category !== txn.category && (
            <p className="review-hint">{nameOf(txn.description, txn.description)} will be {category} from now on.</p>
          )}
          {error && <p className="review-error" role="alert">{error}</p>}
          <div className="review-actions">
            <button type="button" className="btn" onClick={next} disabled={busy}>Skip</button>
            <DemoLock><button type="button" className="btn btn-save" onClick={() => void confirm()} disabled={busy}>
              <Check size={16} aria-hidden="true" /> Confirm
            </button></DemoLock>
          </div>
          <p className="review-keys" aria-hidden="true">Enter to confirm · → to skip · {left} left</p>
        </div>
      ) : (
        <div className="review-done">
          <img src={stevieHappy} alt="" className="review-done-img" />
          <p className="review-done-title">{done > 0 ? 'All caught up' : 'Nothing to review'}</p>
          <p className="review-done-sub">
            {done > 0
              ? `${done} confirmed${queue.length - done > 0 ? `, ${queue.length - done} skipped` : ''}.`
              : 'Every purchase is confirmed.'}
          </p>
          <button type="button" className="btn btn-save" onClick={onClose}>Done</button>
        </div>
      )}
    </Modal>
  );
}
