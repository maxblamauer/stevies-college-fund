import { describe, expect, it } from 'vitest';
import { matchesSearch } from './txnSearch';
import { cleanTags, knownTags, tagQuery, tagTotals } from './tags';

describe('tags', () => {
  it('cleans what was typed', () => {
    expect(cleanTags(' Birthday gifts, #cottage trip ,birthday GIFTS,, ')).toEqual(['Birthday gifts', 'cottage trip']);
    expect(cleanTags('a,b,c,d,e,f')).toHaveLength(5);
    expect(cleanTags(['x'.repeat(40)])[0]).toHaveLength(30);
  });

  it('totals each tag across categories', () => {
    const out = tagTotals([
      { amount: 120, category: 'Shopping', tags: ['Birthday gifts'] },
      { amount: 60, category: 'Restaurants & Dining', tags: ['birthday gifts', 'Cottage trip'] },
      { amount: 20, category: 'Shopping', isCredit: true, tags: ['Birthday gifts'] },
      { amount: 300, category: 'Travel', tags: ['Cottage trip'], partialPayAmount: 150 },
      { amount: 90, category: 'Groceries', tags: ['Cottage trip'], reimbursed: true },
      { amount: 45, category: 'Groceries' },
    ]);
    expect(out).toEqual([
      { tag: 'Cottage trip', total: 210, count: 3, categories: ['Travel', 'Restaurants & Dining', 'Groceries'] },
      { tag: 'Birthday gifts', total: 160, count: 2, categories: ['Shopping', 'Restaurants & Dining'] },
    ]);
  });

  it('suggests the most used tags first', () => {
    expect(knownTags([{ tags: ['Gifts'] }, { tags: ['Trip', 'gifts'] }, {}])).toEqual(['Gifts', 'Trip']);
  });

  it('reads a tag search', () => {
    expect(tagQuery('#Cottage Trip ')).toBe('cottage trip');
    expect(tagQuery('cottage')).toBeNull();
    expect(tagQuery('#')).toBeNull();
  });

  it('search finds notes and tags', () => {
    const t = { description: 'SAMPLE STORE 12', category: 'Shopping', amount: 40, note: 'For the neighbours', tags: ['Housewarming'] };
    expect(matchesSearch(t, 'neighbours', 'Sample Store')).toBe(true);
    expect(matchesSearch(t, 'housewarm', 'Sample Store')).toBe(true);
    expect(matchesSearch(t, '#housewarming', 'Sample Store')).toBe(true);
    expect(matchesSearch(t, '#housewarm', 'Sample Store')).toBe(false);
  });
});
