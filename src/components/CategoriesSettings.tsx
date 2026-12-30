import { useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { allCategories, chartGroups } from '../lib/categoryGroups';
import { categoryColor } from '../lib/appearance';
import type { CustomCategory } from '../types';
import { useDialogs } from './ui/dialogContext';
import { Modal, ModalBodyPanel } from './ui/Modal';
import { RowActions } from './ui/RowActions';

const OWN_GROUP = '';

/** Settings › Categories: the household's own categories, and which chart group each shows under. */
export function CategoriesSettings({
  householdId,
  categories,
  onChange,
}: {
  householdId: string;
  categories: CustomCategory[];
  onChange: (next: CustomCategory[]) => void;
}) {
  const [editing, setEditing] = useState<CustomCategory | 'new' | null>(null);
  const [name, setName] = useState('');
  const [parent, setParent] = useState(OWN_GROUP);
  const dialogs = useDialogs();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<CustomCategory | null>(null);

  const save = async (next: CustomCategory[]) => {
    setSaving(true);
    try {
      await updateDoc(doc(db, 'households', householdId), { customCategories: next });
      onChange(next);
      return true;
    } catch (err) {
      console.error('Failed to save categories:', err);
      setError("Couldn't save. Check your connection and try again.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const openAdd = () => {
    setEditing('new');
    setName('');
    setParent(OWN_GROUP);
    setError('');
  };

  const openEdit = (c: CustomCategory) => {
    setEditing(c);
    setName(c.name);
    setParent(c.parent ?? OWN_GROUP);
    setError('');
  };

  const submit = async () => {
    const isNew = editing === 'new';
    const clean = name.trim().replace(/\s+/g, ' ');
    if (isNew) {
      if (!clean) return setError('Give the category a name.');
      if (clean.length > 30) return setError('Keep the name to 30 characters or fewer.');
      const taken = [...allCategories(), ...chartGroups()].some((c) => c.toLowerCase() === clean.toLowerCase());
      if (taken) return setError(`There's already a category called ${clean}.`);
    }
    const entry: CustomCategory = { name: isNew ? clean : (editing as CustomCategory).name, parent: parent || null };
    const next = isNew
      ? [...categories, entry]
      : categories.map((c) => (c.name === entry.name ? entry : c));
    if (await save(next)) { setEditing(null); dialogs.notify(isNew ? `${entry.name} added` : `${entry.name} saved`); }
  };

  const confirmRemove = async () => {
    if (!removing) return;
    if (await save(categories.filter((c) => c.name !== removing.name))) { setRemoving(null); dialogs.notify(`${removing.name} removed`); }
  };

  return (
    <>
      <div className="section-head">
        <div className="section-head-text">
          <h2 className="mappings-page-section-title">Categories</h2>
          <p className="hint">
            Your own categories, alongside the built-in ones.
          </p>
        </div>
        <button type="button" className="btn btn-sm section-head-action" onClick={openAdd}>
          Add category
        </button>
      </div>

      <div className="table-wrapper">
        <table className="transactions-table mappings-categories-table">
          <thead>
            <tr>
              <th>Category</th>
              <th>Shows under</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {categories.map((c) => (
              <tr key={c.name} className="income-row" onClick={(ev) => { if (!(ev.target as HTMLElement).closest('button')) openEdit(c); }}>
                <td className="mapping-cell-primary">
                  <span className="category-name-cell">
                    <span className="vz-dot" style={{ background: categoryColor(c.name) }} />
                    <button type="button" className="income-person" onClick={() => openEdit(c)}>{c.name}</button>
                  </span>
                </td>
                <td className="mapping-cell-meta">{c.parent ?? 'Its own group'}</td>
                <td className="mapping-cell-actions">
                  <RowActions title={c.name} actions={[{ label: 'Edit', onSelect: () => openEdit(c) }]}>
                    <button type="button" className="btn btn-xs" onClick={() => openEdit(c)}>Edit</button>
                  </RowActions>
                </td>
              </tr>
            ))}
            {categories.length === 0 && (
              <tr>
                <td colSpan={3} className="empty-state" style={{ padding: '20px 14px', borderBottom: 'none' }}>
                  No categories of your own yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Add category' : `Edit ${name}`}
        description="Pick where it shows on the dashboard: as its own group with its own colour, or inside a group like Shopping."
      >
        <ModalBodyPanel>
          <div className="edit-card-panel-fields">
            {editing === 'new' && (
              <label className="edit-card-field">
                <span className="edit-card-field-label">Name</span>
                <input
                  type="text"
                  className="household-input"
                  placeholder="e.g. Baby"
                  maxLength={30}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void submit(); }}
                />
              </label>
            )}
            <label className="edit-card-field">
              <span className="edit-card-field-label">Shows under</span>
              <select className="household-input" value={parent} onChange={(e) => setParent(e.target.value)}>
                <option value={OWN_GROUP}>Its own group</option>
                {chartGroups().map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </label>
            {editing !== 'new' && <p className="hint">The name can't be changed once transactions may use it.</p>}
          </div>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          {editing !== null && editing !== 'new' && (
            <button type="button" className="btn pay-remove edit-card-panel-remove" onClick={() => { const c = editing; setEditing(null); setRemoving(c); }}>
              Remove
            </button>
          )}
          <button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button>
          <button type="button" className="btn btn-save" disabled={saving} onClick={() => void submit()}>
            {editing === 'new' ? 'Add category' : 'Save changes'}
          </button>
        </div>
        {error && <p className="login-error household-inline-error edit-card-panel-error">{error}</p>}
      </Modal>

      <Modal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title="Remove category"
        description={removing ? `${removing.name} won't be offered for new transactions. Transactions already in it keep the label until you change them.` : ''}
      >
        <div className="edit-card-panel-actions">
          <button type="button" className="btn" onClick={() => setRemoving(null)}>Cancel</button>
          <button type="button" className="btn btn-destructive" disabled={saving} onClick={() => void confirmRemove()}>Remove</button>
        </div>
        {error && <p className="login-error household-inline-error edit-card-panel-error">{error}</p>}
      </Modal>
    </>
  );
}
