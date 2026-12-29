import { describe, expect, it } from 'vitest';
import { matchesSearch } from './txnSearch';

const t = { description: 'BOOKSHOP 276 TOWN ON', category: 'Entertainment', cardholder: 'Alex', amount: 1093.7 };

describe('matchesSearch', () => {
  it('finds by name, line, category and person', () => {
    expect(matchesSearch(t, 'books', 'Bookshop')).toBe(true);
    expect(matchesSearch(t, '276 town', 'Bookshop')).toBe(true);
    expect(matchesSearch(t, 'entertain', 'Bookshop')).toBe(true);
    expect(matchesSearch(t, 'alex', 'Bookshop')).toBe(true);
  });

  it('finds by amount, with or without $ and commas', () => {
    expect(matchesSearch(t, '1093.70', 'Bookshop')).toBe(true);
    expect(matchesSearch(t, '$1,093.70', 'Bookshop')).toBe(true);
    expect(matchesSearch(t, '93.7', 'Bookshop')).toBe(true);
  });

  it('shows everything for an empty search, nothing for a miss', () => {
    expect(matchesSearch(t, '  ', 'Bookshop')).toBe(true);
    expect(matchesSearch(t, 'grocer', 'Bookshop')).toBe(false);
  });
});
