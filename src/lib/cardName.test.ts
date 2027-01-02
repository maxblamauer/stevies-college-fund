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
