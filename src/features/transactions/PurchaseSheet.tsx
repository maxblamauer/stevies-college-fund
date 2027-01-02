import { DEMO_LOCK } from '../../lib/locks';
import { DemoLock } from '../../components/ui/Locked';
import { Check, Lock, StickyNote, Trash2 } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { allCategories } from '../../lib/categoryGroups';

export type PurchaseStatus = 'confirmed' | 'unconfirmed' | 'reimbursed' | 'partial' | 'awaiting';

const STATUS_CHOICES: { value: PurchaseStatus; label: string; hint: string }[] = [
  { value: 'confirmed', label: 'Confirmed', hint: 'Looks right' },
  { value: 'unconfirmed', label: 'Unconfirmed', hint: 'Still to check' },
  { value: 'awaiting', label: 'Owed back', hint: 'Paid for someone, waiting to be paid back' },
  { value: 'reimbursed', label: 'Reimbursed', hint: 'Paid back in full' },
  { value: 'partial', label: 'Partly paid back', hint: 'Enter what you paid yourself' },
];

export interface PurchaseSheetProps {
  open: boolean;
  onClose: () => void;
  name: string;
  raw: string;
  amount: string;
  /** "Mon, Dec 28 · Sam · BMO Mastercard" */
  meta: string;
  category: string;
  status: PurchaseStatus;
  /** "Partial $20.00", shown under its choice */
  statusDetail?: string;
  note?: string;
  tags?: string[];
  locked: boolean;
  onCategory: (category: string) => void;
  onStatus: (status: PurchaseStatus) => void;
  onNote: () => void;
  onRemove: () => void;
}

/**
 * Phones: one purchase and everything you can do to it, opened by tapping its row.
 * The table's small controls (category and status menus, tag and bin icons) are hard to hit with a thumb.
 */
export function PurchaseSheet(p: PurchaseSheetProps) {
  return (
    <Modal open={p.open} onClose={p.onClose} title="Purchase" panelClassName="purchase-sheet">
      <div className="purchase-sheet-head">
        <p className="purchase-sheet-amount money">{p.amount}</p>
        <p className="purchase-sheet-name">{p.name}</p>
        {p.raw !== p.name && <p className="purchase-sheet-raw">{p.raw}</p>}
        <p className="purchase-sheet-meta">{p.meta}</p>
      </div>

      {p.locked ? (
        <p className="purchase-sheet-locked"><Lock size={14} aria-hidden /> This year is closed, so this purchase is read-only.</p>
      ) : DEMO_LOCK && (
        <p className="purchase-sheet-locked"><Lock size={14} aria-hidden /> {DEMO_LOCK.saving}</p>
      )}

      <label className="purchase-sheet-field">
        <span>Category</span>
        <select
          className="purchase-sheet-select"
          value={p.category}
          disabled={p.locked || !!DEMO_LOCK}
          onChange={(e) => p.onCategory(e.target.value)}
        >
          {!allCategories().includes(p.category) && <option value={p.category}>{p.category}</option>}
          {allCategories().sort((a, b) => a.localeCompare(b)).map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </label>

      <fieldset className="purchase-sheet-field purchase-sheet-status" disabled={p.locked || !!DEMO_LOCK}>
        <legend>Status</legend>
        <div className="purchase-sheet-choices">
          {STATUS_CHOICES.map((c) => {
            const on = c.value === p.status;
            return (
              <button
                key={c.value}
                type="button"
                className={`purchase-sheet-choice${on ? ' is-on' : ''}`}
                aria-pressed={on}
                onClick={() => p.onStatus(c.value)}
              >
                <span className="purchase-sheet-choice-text">
                  <span>{c.label}</span>
                  <small>{on && c.value === 'partial' && p.statusDetail ? p.statusDetail : c.hint}</small>
                </span>
                {on && <Check size={16} aria-hidden />}
              </button>
            );
          })}
        </div>
      </fieldset>

      {!p.locked && (
        <div className="purchase-sheet-actions">
          <button type="button" className="btn purchase-sheet-action" onClick={p.onNote}>
            <StickyNote size={16} aria-hidden />
            <span>{p.note || p.tags?.length ? 'Edit note and tags' : 'Add a note or tag'}</span>
          </button>
          <DemoLock><button type="button" className="btn btn-remove purchase-sheet-action" onClick={p.onRemove}>
            <Trash2 size={16} aria-hidden />
            <span>Remove purchase</span>
          </button></DemoLock>
        </div>
      )}
    </Modal>
  );
}
