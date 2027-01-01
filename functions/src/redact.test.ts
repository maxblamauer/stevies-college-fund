import { describe, expect, it } from 'vitest';
import { redactStatementText } from './redact';

describe('redactStatementText', () => {
  it('keeps only the last four of card and account numbers', () => {
    expect(redactStatementText('Card number: 5191 2300 1234 5678 MR ALEX MORGAN')).toBe('Card number: XXXX XXXX XXXX 5678 MR ALEX MORGAN');
    expect(redactStatementText('Account 0012345678901')).toBe('Account XXXX XXXX XXXX 8901');
    expect(redactStatementText('Card number: XXXX XXXX XXXX 4417 MR ALEX MORGAN')).toBe('Card number: XXXX XXXX XXXX 4417 MR ALEX MORGAN');
  });

  it('takes out the mailing address, postal codes and email addresses', () => {
    const text = 'ALEX MORGAN\n123 MAPLE AVE APT 4 HAMILTON ON L8P 4R5\nalex@example.com\nStatement date Nov. 3, 2026';
    const out = redactStatementText(text);
    expect(out).not.toMatch(/MAPLE|L8P|example\.com/);
    expect(out).toContain('ALEX MORGAN');
    expect(out).toContain('Statement date Nov. 3, 2026');
  });

  it('leaves purchases, amounts, dates and store numbers alone', () => {
    const lines = 'Oct. 5 Oct. 7 NO FRILLS #3121 HAMILTON ON 45.67\nOct. 10 Oct. 11 SHELL C12345 1,234.56\nPurchases $1,280.23';
    expect(redactStatementText(lines)).toBe(lines);
  });
});
