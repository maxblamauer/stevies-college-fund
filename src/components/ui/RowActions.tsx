import { useState } from 'react';
import { ChevronRight, Lock, MoreHorizontal } from 'lucide-react';
import { Modal } from './Modal';

export interface RowAction {
  label: string;
  /** One line under the label: what the action does */
  hint?: string;
  destructive?: boolean;
  /** Can't be done here (the demo, or your role): a lock in place of the arrow, and onSelect says why */
  locked?: boolean;
  onSelect: () => void;
}

/**
 * Phones: a row's buttons behind one "⋯", opened as a list along the bottom of the screen; a row with
 * a single action gets a "›" that does it straight away. Wide screens keep the inline buttons (pass
 * them as children); CSS shows one or the other.
 */
export function RowActions({ title, actions, children }: { title: string; actions: RowAction[]; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <span className="row-actions-inline">{children}</span>
      {actions.length === 1 ? (
        <button type="button" className="row-actions-more row-actions-one" aria-label={`${actions[0].label} ${title}`} onClick={actions[0].onSelect}>
          {actions[0].locked ? <Lock size={15} aria-hidden /> : <ChevronRight size={18} aria-hidden />}
        </button>
      ) : actions.length > 1 && (
        <button type="button" className="row-actions-more" aria-label={`More for ${title}`} onClick={() => setOpen(true)}>
          <MoreHorizontal size={18} aria-hidden />
        </button>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={title} panelClassName="action-sheet">
        <div className="action-sheet-list">
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              className={`action-sheet-item${a.destructive ? ' is-destructive' : ''}`}
              onClick={() => { setOpen(false); a.onSelect(); }}
            >
              <span>{a.label}</span>
              {a.hint && <small>{a.hint}</small>}
            </button>
          ))}
        </div>
      </Modal>
    </>
  );
}
