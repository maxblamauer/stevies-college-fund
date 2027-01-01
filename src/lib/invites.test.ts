import { describe, expect, it } from 'vitest';
import { inviteLink, looksLikeEmail, newInviteToken, normalEmail, tokenFromHash } from './invites';

describe('invites', () => {
  it('makes long tokens that differ each time', () => {
    const a = newInviteToken();
    expect(a).toMatch(/^[A-Za-z0-9]{24}$/);
    expect(newInviteToken()).not.toBe(a);
  });

  it('reads the token back from its link', () => {
    const t = newInviteToken();
    const link = inviteLink(t, 'https://example.com/app/');
    expect(link).toBe(`https://example.com/app/#join=${t}`);
    expect(tokenFromHash(new URL(link).hash)).toBe(t);
  });

  it('ignores hashes that aren’t an invite, or are too short', () => {
    expect(tokenFromHash('#settings/household')).toBeNull();
    expect(tokenFromHash('#join=short')).toBeNull();
    expect(tokenFromHash('#join=abc<script>defghijklmnopqrstu')).toBeNull();
  });

  it('compares emails the way the rules do', () => {
    expect(normalEmail('  Sam@Example.COM ')).toBe('sam@example.com');
    expect(looksLikeEmail('sam@example.com')).toBe(true);
    expect(looksLikeEmail('sam@example')).toBe(false);
    expect(looksLikeEmail('sam example.com')).toBe(false);
  });
});
