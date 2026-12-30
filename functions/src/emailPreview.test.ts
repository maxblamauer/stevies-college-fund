import { describe, expect, it } from 'vitest';
import { exampleMail, PREVIEW_KINDS } from './mail';

describe('email previews', () => {
  it('has a made-up example for every email that waits for something to happen', () => {
    for (const kind of PREVIEW_KINDS.filter((k) => k !== 'summary' && k !== 'yearReview')) {
      const mail = exampleMail(kind, '2026-12-30', 250);
      expect(mail, kind).not.toBeNull();
      expect(mail!.subject.length, kind).toBeGreaterThan(0);
      expect(mail!.html, kind).toContain('<');
    }
  });

  it('makes the large purchase example bigger than the household’s amount', () => {
    expect(exampleMail('largePurchase', '2026-12-30', 1000)!.text).toContain('1,149.99');
  });
});
