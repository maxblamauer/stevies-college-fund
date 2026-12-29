import { describe, expect, it } from 'vitest';
import { alertText, bearerKey, categoryFromMappings, cycleFor, hashKey, isBmoSender, newAlertKey, torontoDay } from './alerts';

describe('cycleFor', () => {
  it('runs from the day after the last statement to the same day next month', () => {
    expect(cycleFor('2026-12-03', '2026-12-10')).toEqual({ periodStart: '2026-12-04', periodEnd: '2027-01-03' });
    expect(cycleFor('2026-12-03', '2027-01-03')).toEqual({ periodStart: '2026-12-04', periodEnd: '2027-01-03' });
  });

  it('skips ahead when statements are missing', () => {
    expect(cycleFor('2026-10-03', '2026-12-10')).toEqual({ periodStart: '2026-12-04', periodEnd: '2027-01-03' });
  });

  it('is nothing for a purchase already on a statement', () => {
    expect(cycleFor('2026-12-03', '2026-12-03')).toBeNull();
    expect(cycleFor('2026-12-03', '2026-11-20')).toBeNull();
  });

  it('copes with short months', () => {
    expect(cycleFor('2026-01-31', '2026-02-10')).toEqual({ periodStart: '2026-02-01', periodEnd: '2026-02-28' });
  });

  it('uses the calendar month for a card with no statements yet', () => {
    expect(cycleFor(null, '2026-12-10')).toEqual({ periodStart: '2026-12-01', periodEnd: '2026-12-31' });
  });
});

describe('keys', () => {
  it('makes long random keys and reads them from the header', () => {
    const key = newAlertKey();
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newAlertKey()).not.toBe(key);
    expect(bearerKey(`Bearer ${key}`)).toBe(key);
    expect(hashKey(key)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects anything else', () => {
    expect(bearerKey(undefined)).toBeNull();
    expect(bearerKey('Basic abc')).toBeNull();
    expect(bearerKey('Bearer short')).toBeNull();
    expect(bearerKey('Bearer has spaces in it but is long enough')).toBeNull();
  });
});

describe('isBmoSender', () => {
  it('accepts bmo.com addresses', () => {
    expect(isBmoSender('BMO Alerts <alerts@bmo.com>')).toBe(true);
    expect(isBmoSender('noreply@notifications.bmo.com')).toBe(true);
  });

  it('rejects look-alikes', () => {
    expect(isBmoSender('BMO <alerts@bmo.com.evil.io>')).toBe(false);
    expect(isBmoSender('alerts@notbmo.com')).toBe(false);
    expect(isBmoSender('"alerts@bmo.com" <me@gmail.com>')).toBe(false);
  });
});

describe('torontoDay', () => {
  it('uses Toronto’s date, not UTC’s', () => {
    // 11:30 pm in Toronto on Dec 28 is already Dec 29 in UTC
    expect(torontoDay(new Date('2026-12-29T04:30:00Z'))).toBe('2026-12-28');
    expect(torontoDay(new Date('2026-12-29T15:00:00Z'))).toBe('2026-12-29');
  });
});

describe('reading an email', () => {
  it('keeps the words and drops links', () => {
    const text = alertText('Transaction alert', 'Amount: $12.34\n\n\nAt: COFFEE SHOP\nhttps://bmo.com/track?x=1  Manage alerts');
    expect(text).toBe('Subject: Transaction alert\n\nAmount: $12.34\nAt: COFFEE SHOP\n Manage alerts');
  });

  it('applies the household’s category rules first', () => {
    const rules = [{ merchantPattern: 'costco', category: 'Groceries' }];
    expect(categoryFromMappings('COSTCO WHOLESALE W534', rules)).toBe('Groceries');
    expect(categoryFromMappings('SHELL', rules)).toBeNull();
  });
});
