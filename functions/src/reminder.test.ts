import { describe, expect, it } from 'vitest';
import { cycleMonthName, reminderDue, renderReminder } from './reminder';

const cycle = { periodStart: '2026-05-04', periodEnd: '2026-06-03' };

describe('reminderDue', () => {
  it('waits until the cycle has ended', () => {
    expect(reminderDue(cycle, '2026-06-01')).toBe(false);
    expect(reminderDue(cycle, '2026-06-03')).toBe(false);
    expect(reminderDue(cycle, '2026-06-04')).toBe(true);
  });

  it('sends once, and not long after', () => {
    expect(reminderDue({ ...cycle, remindedAt: 1 }, '2026-06-04')).toBe(false);
    expect(reminderDue(cycle, '2026-06-10')).toBe(true);
    expect(reminderDue(cycle, '2026-06-11')).toBe(false);
  });
});

describe('cycleMonthName', () => {
  it('names the month most of the cycle falls in', () => {
    expect(cycleMonthName('2026-05-04', '2026-06-03')).toBe('May');
    expect(cycleMonthName('2026-05-25', '2026-06-24')).toBe('June');
    expect(cycleMonthName('2026-12-20', '2027-01-19')).toBe('January');
  });
});

describe('renderReminder', () => {
  it('counts what needs a look', () => {
    const mail = renderReminder({ ...cycle, purchases: 10, toReview: 3, cardName: 'Test card' }, 'https://example.test/');
    expect(mail.subject).toBe('Your May statement period has ended');
    expect(mail.text).toContain('3 purchases still need a category.');
    expect(mail.text).toContain('(Test card)');
    expect(mail.html).toContain('href="https://example.test/"');
  });

  it('says when everything is confirmed', () => {
    const one = renderReminder({ ...cycle, purchases: 4, toReview: 1 }, 'https://example.test/');
    expect(one.text).toContain('1 purchase still needs a category.');
    const done = renderReminder({ ...cycle, purchases: 4, toReview: 0 }, 'https://example.test/');
    expect(done.text).toContain('All 4 purchases are confirmed.');
  });

  it('escapes the card name', () => {
    const mail = renderReminder({ ...cycle, purchases: 1, toReview: 0, cardName: '<b>' }, 'https://example.test/');
    expect(mail.html).not.toContain('<b>');
  });
});
