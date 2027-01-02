import { describe, expect, it } from 'vitest';
import { cardName } from './cardName';

describe('cardName', () => {
  it('keeps a name that was given', () => expect(cardName('  Travel Visa ', 'TD')).toBe('Travel Visa'));
  it('names a card after its bank when none was given', () => expect(cardName('', 'TD')).toBe('TD card'));
  it('falls back when the bank is unknown', () => {
    expect(cardName('', 'Unknown')).toBe('My card');
    expect(cardName(' ', undefined)).toBe('My card');
  });
});

import { hasStatementDates } from './readStatement';

describe('hasStatementDates', () => {
  it('needs the closing date and both ends of the billing period', () => {
    expect(hasStatementDates({ statementDate: '2026-12-05', periodStart: '2026-11-06', periodEnd: '2026-12-05' })).toBe(true);
    expect(hasStatementDates({ statementDate: '2026-12-05', periodStart: '', periodEnd: '' })).toBe(false);
    expect(hasStatementDates({ statementDate: '', periodStart: '2026-11-06', periodEnd: '2026-12-05' })).toBe(false);
  });
});
