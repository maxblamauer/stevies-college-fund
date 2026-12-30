import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDialogs } from '../ui/dialogContext';
import { CategoriesSettings } from '../CategoriesSettings';
import { allCategories, categoriesVersion } from '../../lib/categoryGroups';
import { collection, getDocs, deleteDoc, doc, orderBy, query, updateDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import { FilterSelect } from '../ui/FilterSelect';
import { Modal, ModalBodyPanel } from '../ui/Modal';
import type { CardProfile } from '../../types';

import { type Mapping, type SettingsProps } from './shared';
import { RowActions } from '../ui/RowActions';



export function RulesSettings({ householdId, customCategories, onCustomCategoriesChange }: SettingsProps) {
  const dialogs = useDialogs();
  const [mappings, setMappings] = useState<Mapping[]>([]);
  const [cardProfiles, setCardProfiles] = useState<(CardProfile & { id: string })[]>([]);
  const [editingMappingId, setEditingMappingId] = useState<string | null>(null);
  const [editMappingPattern, setEditMappingPattern] = useState('');
  const [editMappingCategory, setEditMappingCategory] = useState('');
  const [editMappingError, setEditMappingError] = useState('');
  const [expandedMappingGroups, setExpandedMappingGroups] = useState<Set<string>>(new Set());
  const catVersion = categoriesVersion();
  const categorySelectOptions = useMemo((): { value: string; label: string }[] => {
    const cats = allCategories();
    const seen = new Set<string>(cats);
    const out: { value: string; label: string }[] = cats.map((c) => ({ value: c, label: c }));
    for (const m of mappings) {
      if (!seen.has(m.category)) {
        seen.add(m.category);
        out.push({ value: m.category, label: m.category });
      }
    }
    return out.sort((a, b) => a.label.localeCompare(b.label));
    // catVersion: recompute when the household adds a category
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mappings, catVersion]);

  const normalizeMappingPattern = (raw: string) => raw.trim().toLowerCase();

  const fetchMappings = useCallback(async () => {
    const q = query(collection(db, 'households', householdId, 'categoryMappings'), orderBy('merchantPattern'));
    const snap = await getDocs(q);
    setMappings(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Mapping)));
  }, [householdId]);
  const fetchCardProfiles = useCallback(async () => {
    const snap = await getDocs(collection(db, 'households', householdId, 'cardProfiles'));
    setCardProfiles(snap.docs.map((d) => ({ id: d.id, ...d.data() } as CardProfile & { id: string })));
  }, [householdId]);
  useEffect(() => {
    fetchMappings();
    fetchCardProfiles();
  }, [fetchMappings, fetchCardProfiles]);
  const deleteMappingDoc = async (id: string) => {
    await deleteDoc(doc(db, 'households', householdId, 'categoryMappings', id));
    fetchMappings();
  };

  const removeMapping = async (id: string) => {
    const m = mappings.find((x) => x.id === id);
    const body = m ? `“${m.merchantPattern}” → ${m.category} will be removed.` : 'This rule will be removed.';
    if (!await dialogs.confirm({ title: 'Remove rule?', body, confirmLabel: 'Remove', destructive: true })) return;
    try {
      await deleteMappingDoc(id);
    } catch (err) {
      console.error('Remove error:', err);
      dialogs.notify('Couldn’t remove that. Try again.');
    }
  };
  const mappingPatternTaken = (normalized: string, exceptId?: string) =>
    mappings.some(
      (m) => normalizeMappingPattern(m.merchantPattern) === normalized && m.id !== exceptId
    );

  const startEditMapping = (m: Mapping) => {
    setEditingMappingId(m.id);
    setEditMappingPattern(m.merchantPattern);
    setEditMappingCategory(m.category);
    setEditMappingError('');
  };

  const cancelEditMapping = () => {
    setEditingMappingId(null);
    setEditMappingError('');
  };

  const saveEditMapping = async () => {
    if (!editingMappingId) return;
    const normalized = normalizeMappingPattern(editMappingPattern);
    if (!normalized) {
      setEditMappingError('Pattern cannot be empty.');
      return;
    }
    if (mappingPatternTaken(normalized, editingMappingId)) {
      setEditMappingError('Another rule already uses this pattern.');
      return;
    }
    if (!categorySelectOptions.some((o) => o.value === editMappingCategory)) {
      setEditMappingError('Pick a valid category.');
      return;
    }
    setEditMappingError('');
    try {
      await updateDoc(doc(db, 'households', householdId, 'categoryMappings', editingMappingId), {
        merchantPattern: normalized,
        category: editMappingCategory,
      });
      setEditingMappingId(null);
      fetchMappings();
    } catch (err) {
      console.error('Save mapping error:', err);
      setEditMappingError(err instanceof Error ? err.message : 'Could not save.');
    }
  };

  return (
    <>
          <CategoriesSettings householdId={householdId} categories={customCategories} onChange={onCustomCategoriesChange} />

          {/* Mappings Section */}
          <h2 className="mappings-page-section-title">Store rules</h2>
          <p className="hint">Saved when you set a store’s category. New purchases from that store use it.</p>

          {mappings.length === 0 ? (
            <p className="empty-state">
              No custom mappings yet. Confirm or edit transaction categories from the Transactions tab to build rules here.
            </p>
          ) : (
            (() => {
              // Group mappings by card
              const byCard = new Map<string, Mapping[]>();
              const ungrouped: Mapping[] = [];
              for (const m of mappings) {
                if (m.cardProfileId) {
                  if (!byCard.has(m.cardProfileId)) byCard.set(m.cardProfileId, []);
                  byCard.get(m.cardProfileId)!.push(m);
                } else {
                  ungrouped.push(m);
                }
              }
              const groups: { key: string; label: string; items: Mapping[] }[] = [];
              for (const [profileId, items] of byCard) {
                const profile = cardProfiles.find((p) => p.id === profileId);
                groups.push({
                  key: profileId,
                  label: profile ? `${profile.cardLabel} (${profile.bankName})` : 'Unknown Card',
                  items,
                });
              }
              if (ungrouped.length > 0) {
                groups.push({ key: '__general__', label: 'General', items: ungrouped });
              }

              const toggleGroup = (key: string) => {
                setExpandedMappingGroups((prev) => {
                  const next = new Set(prev);
                  if (next.has(key)) next.delete(key); else next.add(key);
                  return next;
                });
              };

              return groups.map((group) => {
                const isExpanded = expandedMappingGroups.has(group.key);
                return (
                  <div key={group.key} className="mappings-card-group">
                    <button
                      type="button"
                      className="mappings-card-group-header"
                      onClick={() => toggleGroup(group.key)}
                      aria-expanded={isExpanded}
                    >
                      <span className="mappings-card-group-chevron" data-expanded={isExpanded}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="9 6 15 12 9 18" />
                        </svg>
                      </span>
                      <span className="mappings-card-group-label">{group.label}</span>
                      <span className="mappings-card-group-count">{group.items.length} mapping{group.items.length !== 1 ? 's' : ''}</span>
                    </button>
                    {isExpanded && (
                      <div className="table-wrapper">
                        <table className="transactions-table mappings-rules-table">
                          <thead>
                            <tr>
                              <th>Merchant Pattern</th>
                              <th>Category</th>
                              <th></th>
                            </tr>
                          </thead>
                          <tbody>
                            {group.items.map((m) => (
                              <tr key={m.id}>
                                <td className="mapping-pattern-cell">
                                  <code className="mapping-pattern-badge">{m.merchantPattern}</code>
                                </td>
                                <td className="mapping-category-cell">
                                  <span
                                    className={`category-badge cat-${m.category.toLowerCase().replace(/[^a-z]/g, '-')}`}
                                  >
                                    {m.category}
                                  </span>
                                </td>
                                <td className="mapping-cell-actions">
                                  <RowActions title={m.merchantPattern} actions={[
                                    { label: 'Edit', onSelect: () => startEditMapping(m) },
                                    { label: 'Remove', destructive: true, onSelect: () => void removeMapping(m.id) },
                                  ]}>
                                    <button type="button" className="btn btn-xs" onClick={() => startEditMapping(m)}>
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-xs btn-destructive"
                                      onClick={() => void removeMapping(m.id)}
                                    >
                                      Remove
                                    </button>
                                  </RowActions>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              });
            })()
          )}
      <Modal
        open={editingMappingId !== null}
        onClose={cancelEditMapping}
        title="Edit rule"
        description="Pattern is saved lowercase; descriptions match if they include this text."
      >
        <ModalBodyPanel>
          <div className="edit-card-panel-fields">
            <label className="edit-card-field">
              <span className="edit-card-field-label">Merchant pattern</span>
              <input
                type="text"
                className="household-input"
                value={editMappingPattern}
                onChange={(e) => setEditMappingPattern(e.target.value)}
              />
            </label>
            <label className="edit-card-field">
              <span className="edit-card-field-label">Category</span>
              <FilterSelect
                className="filter-pill mapping-category-select"
                value={editMappingCategory}
                onChange={setEditMappingCategory}
                options={categorySelectOptions}
              />
            </label>
          </div>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          <button type="button" className="btn" onClick={cancelEditMapping}>
            Cancel
          </button>
          <button type="button" className="btn btn-save" onClick={() => void saveEditMapping()}>
            Save changes
          </button>
        </div>
        {editMappingError && (
          <p className="login-error household-inline-error edit-card-panel-error">{editMappingError}</p>
        )}
      </Modal>

    </>
  );
}
