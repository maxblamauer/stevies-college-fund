/**
 * Notes and tags on purchases. A tag is a short label like "Birthday gifts" or "Cottage trip" that can
 * cross categories, so its total answers "what did that cost, all in?".
 */

export const MAX_TAGS = 5;
export const MAX_TAG_LENGTH = 30;
export const MAX_NOTE_LENGTH = 200;

/** Typed tags → a clean list: split on commas, trimmed, no duplicates (ignoring case), the first spelling kept. */
export function cleanTags(input: string | string[]): string[] {
  const parts = (Array.isArray(input) ? input : input.split(','))
    .map((t) => t.replace(/\s+/g, ' ').trim().replace(/^#\s*/, '').slice(0, MAX_TAG_LENGTH).trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of parts) {
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out.slice(0, MAX_TAGS);
}

export interface TaggedTxn {
  amount: number;
  category: string;
  isCredit?: boolean;
  reimbursed?: boolean;
  partialPayAmount?: number | null;
  tags?: string[];
}

export interface TagTotal { tag: string; total: number; count: number; categories: string[] }

/** What a purchase cost: refunds taken off, nothing if paid back, the paid part if partly paid back */
const paid = (t: TaggedTxn) =>
  (t.isCredit ? -t.amount : t.reimbursed ? 0 : t.partialPayAmount != null && t.partialPayAmount > 0 ? Math.min(t.partialPayAmount, t.amount) : t.amount);

/** Each tag's total, purchase count and categories, largest first. Tags match ignoring case. */
export function tagTotals(txns: TaggedTxn[]): TagTotal[] {
  const by = new Map<string, TagTotal & { cats: Map<string, number> }>();
  for (const t of txns) {
    for (const tag of t.tags ?? []) {
      const key = tag.toLowerCase();
      const e = by.get(key) ?? { tag, total: 0, count: 0, categories: [], cats: new Map() };
      e.total += paid(t);
      if (!t.isCredit) e.count += 1;
      e.cats.set(t.category, (e.cats.get(t.category) ?? 0) + Math.abs(paid(t)));
      by.set(key, e);
    }
  }
  return [...by.values()]
    .map(({ cats, ...e }) => ({ ...e, total: Math.round(e.total * 100) / 100, categories: [...cats].sort((a, b) => b[1] - a[1]).map(([c]) => c) }))
    .sort((a, b) => b.total - a.total);
}

/** Every tag in use, most used first, for suggestions */
export function knownTags(txns: { tags?: string[] }[]): string[] {
  const count = new Map<string, { tag: string; n: number }>();
  for (const t of txns) for (const tag of t.tags ?? []) {
    const e = count.get(tag.toLowerCase()) ?? { tag, n: 0 };
    e.n += 1;
    count.set(tag.toLowerCase(), e);
  }
  return [...count.values()].sort((a, b) => b.n - a.n || a.tag.localeCompare(b.tag)).map((e) => e.tag);
}

/** "#cottage trip" in search: purchases with exactly that tag */
export function tagQuery(query: string): string | null {
  const q = query.trim();
  return q.startsWith('#') && q.length > 1 ? q.slice(1).trim().toLowerCase() : null;
}
