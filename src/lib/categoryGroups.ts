import { CATEGORIES, type CustomCategory } from '../types';

/** Built-in parent rollups for dashboard pie / bars; children are stored on each transaction. */
export const BASE_PARENTS: Record<string, readonly string[]> = {
  Shopping: ['Shopping - Home', 'Shopping - General', 'Shopping - Clothing', 'Shopping - Online'],
  Groceries: ['Groceries', 'Alcohol & Liquor'],
  Utilities: ['Utilities', 'Fees & Charges'],
  // Car costs sit with gas and transit: a big repair isn't a utility bill
  Transportation: ['Gas & Fuel', 'Rides & Transit', 'Transportation', 'Auto & Maintenance'],
  'Food & Dining': ['Restaurants & Dining', 'Convenience Store'],
  Lifestyle: ['Entertainment', 'Subscriptions'],
};

/*
 * The live category set: the built-in one plus the household's own categories (Settings › Categories).
 * These objects are updated in place by setCustomCategories, which App calls before its children render,
 * so every import sees the household's categories without passing them through props.
 */
export const PARENT_CATEGORIES: Record<string, readonly string[]> = { ...BASE_PARENTS };
/** child category string → parent name (for filters & deep links). */
export const CHILD_TO_PARENT: Record<string, string> = {};
export const PARENT_CATEGORY_NAMES: string[] = [];

let customs: CustomCategory[] = [];
let version = 0;

function rebuild() {
  for (const k of Object.keys(PARENT_CATEGORIES)) delete PARENT_CATEGORIES[k];
  for (const [k, v] of Object.entries(BASE_PARENTS)) PARENT_CATEGORIES[k] = [...v];
  for (const c of customs) {
    if (!c.parent) continue;
    // Shown under a single built-in category (like Health): that category becomes a group holding both
    PARENT_CATEGORIES[c.parent] = [...(PARENT_CATEGORIES[c.parent] ?? [c.parent]), c.name];
  }
  for (const k of Object.keys(CHILD_TO_PARENT)) delete CHILD_TO_PARENT[k];
  for (const [parent, children] of Object.entries(PARENT_CATEGORIES)) {
    for (const child of children) CHILD_TO_PARENT[child] = parent;
  }
  PARENT_CATEGORY_NAMES.splice(0, PARENT_CATEGORY_NAMES.length, ...Object.keys(PARENT_CATEGORIES));
  version += 1;
}
rebuild();

/** Install the household's own categories. Cheap to call on every render: does nothing if unchanged. */
export function setCustomCategories(list: CustomCategory[]): void {
  if (list === customs) return;
  if (JSON.stringify(list) === JSON.stringify(customs)) { customs = list; return; }
  customs = list;
  rebuild();
}

export function customCategories(): readonly CustomCategory[] {
  return customs;
}

/** Changes whenever the category set does; caches keyed on categories include it. */
export function categoriesVersion(): number {
  return version;
}

/** Every category a transaction can have: built-in ones, then the household's own, with Other last. */
export function allCategories(): string[] {
  const base = CATEGORIES.filter((c) => c !== 'Other');
  return [...base, ...customs.map((c) => c.name), 'Other'];
}

/** The groups the dashboard charts show, which a new category can be shown under. */
export function chartGroups(): string[] {
  const out = new Set<string>();
  for (const c of CATEGORIES) {
    if (c === 'Payment' || c === 'Cashback' || c === 'Other') continue;
    out.add(CHILD_TO_PARENT[c] ?? c);
  }
  return [...out].sort((a, b) => a.localeCompare(b));
}

/** True if transaction category should show when the given filter is selected (exact leaf or whole parent). */
export function transactionMatchesCategoryFilter(txnCategory: string, filterCategory: string): boolean {
  if (!filterCategory) return true;
  if (txnCategory === filterCategory) return true;
  return CHILD_TO_PARENT[txnCategory] === filterCategory;
}
