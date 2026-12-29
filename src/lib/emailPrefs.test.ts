import { describe, expect, it } from 'vitest';
import { wantsEmail } from './emailPrefs';

describe('wantsEmail', () => {
  it('uses the person’s choice, then the old household switches', () => {
    expect(wantsEmail('summary', { summary: true }, {})).toBe(true);
    expect(wantsEmail('summary', undefined, { summaryEmail: true })).toBe(true);
    expect(wantsEmail('weekly', undefined, {})).toBe(false);
    expect(wantsEmail('alertsStopped', undefined, {})).toBe(true);
  });
});
