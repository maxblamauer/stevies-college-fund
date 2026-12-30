import { tagQuery } from './tags';

/**
 * Search in Transactions: by store name, the statement's own line, category, cardholder, amount, note or tag.
 * "#name" finds purchases with exactly that tag.
 */
export function matchesSearch(
  t: { description: string; category: string; cardholder?: string; amount: number; note?: string; tags?: string[] },
  query: string,
  tidyName: string,
): boolean {
  const tag = tagQuery(query);
  if (tag) return (t.tags ?? []).some((x) => x.toLowerCase() === tag);
  const q = query.trim().toLowerCase().replace(/[$,]/g, '');
  if (!q) return true;
  return [t.description, tidyName, t.category, t.cardholder ?? '', t.amount.toFixed(2), t.note ?? '', ...(t.tags ?? [])]
    .some((v) => v.toLowerCase().includes(q));
}
