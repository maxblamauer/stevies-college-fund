import { describe, expect, it } from 'vitest';
import { isPayment } from './payments';

describe('isPayment', () => {
  it('spots payments to the card', () => {
    expect(isPayment({ description: 'PAYMENT RECEIVED - THANK YOU' })).toBe(true);
    expect(isPayment({ description: 'PRE-AUTHORIZED PAYMENT - THANK YOU' })).toBe(true);
    expect(isPayment({ description: 'TRANSFER FROM ACCOUNT', category: 'Payment' })).toBe(true);
  });

  it('leaves purchases and refunds alone', () => {
    expect(isPayment({ description: 'PAYMENTUS-SERVICE-FEE TORONTO ON' })).toBe(false);
    expect(isPayment({ description: 'SHOP REFUND', category: 'Shopping' })).toBe(false);
  });
});
