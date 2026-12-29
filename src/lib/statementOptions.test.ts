import { describe, expect, it } from 'vitest';
import { statementOptions } from './statementOptions';

const dec = { id: 'a', statementDate: '2026-12-20', periodStart: '2026-11-21', periodEnd: '2026-12-20', cardProfileId: 'bmo' };
const decAmex = { id: 'b', statementDate: '2026-12-05', periodStart: '2026-11-06', periodEnd: '2026-12-05', cardProfileId: 'amex' };

describe('statementOptions', () => {
  it('groups statements under their month and names the card when asked', () => {
    const labels: Record<string, string> = { bmo: 'BMO', amex: 'Amex' };
    expect(statementOptions([dec, decAmex], 'spent', (id) => (id ? labels[id] : undefined))).toEqual([
      { value: 'a', group: 'December 2026', label: 'BMO · Nov 21–Dec 20' },
      { value: 'b', group: 'November 2026', label: 'Amex · Nov 6–Dec 5' },
    ]);
  });

  it('shows just the days for one card, and says when a statement is still open', () => {
    expect(statementOptions([{ ...dec, status: 'in-progress' }], 'spent')).toEqual([
      { value: 'a', group: 'December 2026', label: 'in progress' },
    ]);
  });
});
