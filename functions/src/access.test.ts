import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { mayCreateHousehold, requireApprovedMember } from './access';

/** A pretend Firestore holding just these documents (path -> fields) */
function fakeDb(docs: Record<string, Record<string, unknown>>): Firestore {
  return {
    doc: (path: string) => ({
      get: async () => ({ exists: path in docs, get: (field: string) => docs[path]?.[field] }),
    }),
  } as unknown as Firestore;
}

const base = {
  'config/access': { claudeHouseholds: ['home1'] },
  'users/me': { householdId: 'home1' },
  'households/home1': { createdBy: 'me' },
  'households/home1/members/me': {},
};

describe('requireApprovedMember', () => {
  it('lets in a member of an approved household', async () => {
    await expect(requireApprovedMember(fakeDb(base), 'me')).resolves.toBe('home1');
  });

  it('refuses when signed out', async () => {
    await expect(requireApprovedMember(fakeDb(base), undefined)).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('refuses someone without a household', async () => {
    await expect(requireApprovedMember(fakeDb(base), 'stranger')).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('refuses a household that is not approved, even its creator', async () => {
    const db = fakeDb({
      ...base,
      'users/stranger': { householdId: 'theirs' },
      'households/theirs': { createdBy: 'stranger' },
      'households/theirs/members/stranger': {},
    });
    await expect(requireApprovedMember(db, 'stranger')).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('refuses someone who points their user record at an approved household they are not in', async () => {
    const db = fakeDb({ ...base, 'users/stranger': { householdId: 'home1' } });
    await expect(requireApprovedMember(db, 'stranger')).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('refuses the creator once they are no longer a member (handed on and left, or removed)', async () => {
    const gone = Object.fromEntries(Object.entries({ ...base, 'households/home1': { createdBy: 'me', ownerId: 'partner' } }).filter(([p]) => p !== 'households/home1/members/me'));
    await expect(requireApprovedMember(fakeDb(gone), 'me')).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('keeps settings (card alerts, paystubs) from a user, but not from anyone else', async () => {
    const user = fakeDb({ ...base, 'households/home1/members/me': { role: 'user' }, 'households/home1': { createdBy: 'boss' } });
    await expect(requireApprovedMember(user, 'me')).resolves.toBe('home1');
    await expect(requireApprovedMember(user, 'me', { setUp: true })).rejects.toMatchObject({ code: 'permission-denied' });
    for (const role of ['admin', 'member', undefined]) {
      const db = fakeDb({ ...base, 'households/home1/members/me': { role }, 'households/home1': { createdBy: 'boss' } });
      await expect(requireApprovedMember(db, 'me', { setUp: true })).resolves.toBe('home1');
    }
    // The owner, whatever their membership says
    const owner = fakeDb({ ...base, 'households/home1/members/me': { role: 'user' }, 'households/home1': { createdBy: 'boss', ownerId: 'me' } });
    await expect(requireApprovedMember(owner, 'me', { setUp: true })).resolves.toBe('home1');
  });

  it('refuses everyone when config/access is missing or malformed', async () => {
    const withoutAccess = Object.fromEntries(Object.entries(base).filter(([path]) => path !== 'config/access'));
    await expect(requireApprovedMember(fakeDb(withoutAccess), 'me')).rejects.toMatchObject({ code: 'permission-denied' });
    const bad = fakeDb({ ...base, 'config/access': { claudeHouseholds: 'home1' } });
    await expect(requireApprovedMember(bad, 'me')).rejects.toMatchObject({ code: 'permission-denied' });
  });
});

describe('mayCreateHousehold', () => {
  const db = fakeDb({ 'config/access': { householdCreators: ['friend@example.com'] } });
  it('says yes only for a verified email on the list', async () => {
    await expect(mayCreateHousehold(db, 'friend@example.com', true)).resolves.toBe(true);
    await expect(mayCreateHousehold(db, 'friend@example.com', false)).resolves.toBe(false);
    await expect(mayCreateHousehold(db, 'stranger@example.com', true)).resolves.toBe(false);
    await expect(mayCreateHousehold(db, undefined, true)).resolves.toBe(false);
  });
  it('says no to everyone when the list is missing', async () => {
    await expect(mayCreateHousehold(fakeDb({}), 'friend@example.com', true)).resolves.toBe(false);
  });
});
