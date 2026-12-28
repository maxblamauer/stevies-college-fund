import { describe, expect, it } from 'vitest';
import { categorizeTransaction, extractMerchantPattern } from './categorize';

describe('categorizeTransaction', () => {
  it('prefers a saved mapping, ignoring case, and marks it confirmed', () => {
    expect(categorizeTransaction('NO FRILLS #3121 HAMILTON ON', [{ merchantPattern: 'No Frills', category: 'Shopping - Home' }]))
      .toEqual({ category: 'Shopping - Home', confirmed: true });
  });

  it('uses the first matching mapping', () => {
    const mappings = [
      { merchantPattern: 'amazon', category: 'Shopping - Online' },
      { merchantPattern: 'amazon prime', category: 'Subscriptions' },
    ];
    expect(categorizeTransaction('AMAZON PRIME*AB12', mappings).category).toBe('Shopping - Online');
  });

  it('falls back to keywords, unconfirmed', () => {
    expect(categorizeTransaction('NO FRILLS #3121 HAMILTON ON', [])).toEqual({ category: 'Groceries', confirmed: false });
    expect(categorizeTransaction('SHELL C12345 TORONTO ON', []).category).toBe('Gas & Fuel');
    expect(categorizeTransaction('PAYMENT RECEIVED - THANK YOU', []).category).toBe('Payment');
    expect(categorizeTransaction('CASHBACK REDEMPTION', []).category).toBe('Cashback');
  });

  it('treats unknown foreign-currency charges as travel', () => {
    expect(categorizeTransaction('USD 12.00@1.38 HOTEL SOMEWHERE', []).category).toBe('Travel');
  });

  it('categorizes the merchant inside a foreign-currency line', () => {
    expect(categorizeTransaction('USD 30.00@1.38 WHOLE FOODS NYC', []).category).toBe('Groceries');
  });

  it('says Other when nothing matches', () => {
    expect(categorizeTransaction('ZZQX UNKNOWN 123', [])).toEqual({ category: 'Other', confirmed: false });
  });
});

describe('extractMerchantPattern', () => {
  it('drops store numbers, province codes and trailing digits', () => {
    expect(extractMerchantPattern('NO FRILLS #3121 HAMILTON ON')).toBe('no frills hamilton');
    expect(extractMerchantPattern('TIM HORTONS 1234')).toBe('tim hortons');
  });

  it('drops * reference codes', () => {
    expect(extractMerchantPattern('AMAZON.CA*AB12CD')).toBe('amazon.ca');
  });

  it('keeps at most three words', () => {
    expect(extractMerchantPattern('THE BIG GREEN APPLE STORE')).toBe('the big green');
  });

  it('uses the merchant from a foreign-currency line', () => {
    expect(extractMerchantPattern('USD 30.00@1.38 WHOLE FOODS NYC')).toBe('whole foods nyc');
  });
});
