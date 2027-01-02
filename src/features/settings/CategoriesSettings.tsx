import { DemoLock } from '../../components/ui/Locked';
import { useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import { allCategories, chartGroups } from '../../lib/categoryGroups';
import { categoryColor } from '../../lib/appearance';
import type { CustomCategory } from '../../types';
import { useDialogs } from '../../components/ui/dialogContext';
import { Modal, ModalBodyPanel } from '../../components/ui/Modal';
import { RowActions } from '../../components/ui/RowActions';
import { SectionHead } from '../../components/ui/SectionHead';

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

  const remove = async (c: CustomCategory) => {
    const ok = await dialogs.confirm({
      title: 'Remove category',
      body: `${c.name} won't be offered for new transactions. Transactions already in it keep the label until you change them.`,
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!ok) return;
    if (await save(categories.filter((x) => x.name !== c.name))) dialogs.notify(`${c.name} removed`);
    else dialogs.notify('Couldn’t remove that. Try again.');
  };

  return (
    <>
      <SectionHead
        title="Categories"
        hint="Your own categories, alongside the built-in ones."
        action={
          <button type="button" className="btn btn-sm section-head-action" onClick={openAdd}>
            Add category
          </button>
        }
      />

      <div className="table-wrapper">
        <table className="data-table categories-table">
          <thead>
            <tr>
              <th>Category</th>
              <th>Shows under</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {categories.map((c) => (
              <tr key={c.name} className="income-row">
                <td className="primary-cell">
                  <span className="category-name-cell">
                    <span className="vz-dot" style={{ background: categoryColor(c.name) }} />
                    <strong className="income-person">{c.name}</strong>
                  </span>
                </td>
                <td className="meta-cell">{c.parent ?? 'Its own group'}</td>
                <td className="actions-cell">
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
                  className="text-input"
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
              <select className="text-input" value={parent} onChange={(e) => setParent(e.target.value)}>
                <option value={OWN_GROUP}>Its own group</option>
                {chartGroups().map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </label>
            {editing !== 'new' && <p className="hint">The name can't be changed once transactions may use it.</p>}
          </div>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          {editing !== null && editing !== 'new' && (
            <DemoLock><button type="button" className="btn btn-remove" onClick={() => { const c = editing; setEditing(null); void remove(c); }}>
              Remove
            </button></DemoLock>
          )}
          <button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button>
          <DemoLock><button type="button" className="btn btn-save" disabled={saving} onClick={() => void submit()}>
            {editing === 'new' ? 'Add category' : 'Save'}
          </button></DemoLock>
        </div>
        {error && <p className="login-error household-inline-error edit-card-panel-error">{error}</p>}
      </Modal>
    </>
  );
}
