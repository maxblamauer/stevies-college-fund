/** "PAYMENT RECEIVED - THANK YOU", "PRE-AUTHORIZED PAYMENT - THANK YOU" */
export function isPaymentLine(desc: string): boolean {
  return /\bPAYMENT\b.*\bTHANK\s*YOU\b|^PAYMENT\s+RECEIVED\b/i.test(desc);
}

/**
 * A payment to the card. Read, so the statement's credits total can be checked, but never saved or
 * shown: nothing in the app uses them.
 */
export function isPayment(t: { description?: string; category?: string }): boolean {
  return t.category === 'Payment' || isPaymentLine(t.description ?? '');
}
