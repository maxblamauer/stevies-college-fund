/**
 * Notes and tags on purchases, for Transactions: the editor for one purchase, and the Tags window
 * with each tag's total across categories.
 */
import { useState } from 'react';
import { cleanTags, MAX_NOTE_LENGTH, MAX_TAGS, tagTotals, type TaggedTxn } from '../lib/tags';
import { Modal, ModalBodyPanel } from './ui/Modal';
import './TxnTags.css';

const fmt = (n: number) => n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });

/** The note and tags shown under a purchase's name */
export function TxnMeta({ note, tags, onTag }: { note?: string; tags?: string[]; onTag: (tag: string) => void }) {
  if (!note && !tags?.length) return null;
  return (
    <span className="txn-meta">
      {tags?.map((t) => (
        <button key={t} type="button" className="txn-tag" onClick={() => onTag(t)} title={`Show everything tagged ${t}`}>{t}</button>
      ))}
      {note && <span className="txn-note">{note}</span>}
    </span>
  );
}

export function TxnNoteEditor({ open, title, amount, note, tags, suggestions, onSave, onClose }: {
  open: boolean;
  /** The store, for the window's heading */
  title: string;
  amount: number;
  note?: string;
  tags?: string[];
  /** Tags already used elsewhere, most used first */
  suggestions: string[];
  onSave: (note: string, tags: string[]) => Promise<void>;
  onClose: () => void;
}) {
  const [noteText, setNoteText] = useState(note ?? '');
  const [tagText, setTagText] = useState((tags ?? []).join(', '));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const current = cleanTags(tagText);
  const offered = suggestions.filter((s) => !current.some((c) => c.toLowerCase() === s.toLowerCase())).slice(0, 6);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await onSave(noteText.trim().slice(0, MAX_NOTE_LENGTH), current);
      onClose();
    } catch (err) {
      console.error('Failed to save the note:', err);
      setError('Couldn’t save. Try again.');
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Note and tags" description={<>{title} · <span className="money">{fmt(amount)}</span></>}>
      <ModalBodyPanel>
        <label className="txn-tags-field">
          <span>Note</span>
          <textarea
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            maxLength={MAX_NOTE_LENGTH}
            rows={2}
            placeholder="Birthday present for Sam"
          />
        </label>
        <label className="txn-tags-field">
          <span>Tags <em>Commas between, up to {MAX_TAGS}</em></span>
          <input
            type="text"
            value={tagText}
            onChange={(e) => setTagText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }}
            placeholder="Gifts, Cottage trip"
          />
        </label>
        {offered.length > 0 && current.length < MAX_TAGS && (
          <div className="txn-tags-suggest" aria-label="Tags you’ve used">
            {offered.map((s) => (
              <button key={s} type="button" className="txn-tag" onClick={() => setTagText(cleanTags([...current, s]).join(', '))}>+ {s}</button>
            ))}
          </div>
        )}
        {error && <p className="txn-tags-error" role="alert">{error}</p>}
      </ModalBodyPanel>
      <div className="edit-card-panel-actions">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-save" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </Modal>
  );
}

export function TagTotalsWindow({ open, txns, onPick, onClose }: {
  open: boolean;
  txns: TaggedTxn[];
  onPick: (tag: string) => void;
  onClose: () => void;
}) {
  const totals = tagTotals(txns);
  return (
    <Modal open={open} onClose={onClose} title="Tags" description="What each tag cost, across categories.">
      {totals.length === 0 ? (
        <p className="txn-tags-empty">No tags yet. Add one from a purchase’s tag button.</p>
      ) : (
        <ul className="txn-tags-list">
          {totals.map((t) => (
            <li key={t.tag}>
              <button type="button" onClick={() => { onPick(t.tag); onClose(); }}>
                <span className="txn-tags-name">
                  {t.tag}
                  <span>{t.count} purchase{t.count === 1 ? '' : 's'} · {t.categories.slice(0, 3).join(', ')}{t.categories.length > 3 ? ` +${t.categories.length - 3}` : ''}</span>
                </span>
                <span className="money">{fmt(t.total)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
