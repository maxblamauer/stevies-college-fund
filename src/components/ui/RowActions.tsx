import { useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { Modal } from './Modal';

export interface RowAction {
  label: string;
  /** One line under the label: what the action does */
  hint?: string;
  destructive?: boolean;
  onSelect: () => void;
}

/**
 * Phones: a row's buttons behind one "⋯", opened as a list along the bottom of the screen.
 * Wide screens keep the inline buttons (pass them as children); CSS shows one or the other.
 */
export function RowActions({ title, actions, children }: { title: string; actions: RowAction[]; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <span className="row-actions-inline">{children}</span>
      {actions.length > 0 && (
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
