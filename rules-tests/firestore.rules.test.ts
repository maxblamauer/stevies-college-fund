/**
 * Runs firestore.rules in the Firestore emulator and tries what a stranger, an approved person and a
 * member can and can't do. Run with `npm run test:rules` (needs Java for the emulator).
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { Timestamp, collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, updateDoc, where, writeBatch, type Firestore } from 'firebase/firestore';

let env: RulesTestEnvironment;

const HOUSEHOLD = 'home1';
const CODE = 'ABCDEFGHJK';

/** A signed-in Google user. Made-up people. */
const as = (uid: string, email: string, verified = true) =>
  env.authenticatedContext(uid, { email, email_verified: verified }).firestore();
const owner = () => as('owner', 'owner@example.com');
const partner = () => as('partner', 'partner@example.com');
const stranger = () => as('stranger', 'stranger@example.com');
const approved = () => as('approved', 'approved@example.com');

const newHousehold = (createdBy: string) => ({ name: 'Home', createdBy });

/** An invite for someone, made by the owner: made-up token, good for `days` days */
const TOKEN = 'T0KEN-FOR-STRANGER-0001';
// Joining: the member doc and using up the invite, in one step (as the app does)
const join = (db: Firestore, path: string, data: Record<string, unknown>, token = TOKEN) => {
  const batch = writeBatch(db);
  batch.set(doc(db, path), { ...data, inviteToken: token });
  batch.delete(doc(db, `householdInvites/${token}`));
  return batch.commit();
};
const inDays = (days: number) => Timestamp.fromMillis(Date.now() + days * 86_400_000);
const invite = (email = 'stranger@example.com', days = 7) => ({
  householdId: HOUSEHOLD, householdName: 'Home', email, role: 'member', invitedBy: 'owner', invitedByName: 'Owner',
  createdAt: Timestamp.now(), expiresAt: inDays(days),
});
const putInvite = (token: string, data: Record<string, unknown>) =>
  env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), `householdInvites/${token}`), data));

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-spending-tracker',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'config/access'), {
      householdCreators: ['owner@example.com', 'approved@example.com'],
      claudeHouseholds: [HOUSEHOLD],
    });
    await setDoc(doc(db, `households/${HOUSEHOLD}`), { name: 'Home', createdBy: 'owner', inviteCode: CODE });
    await setDoc(doc(db, `households/${HOUSEHOLD}/members/owner`), { name: 'Owner' });
    await setDoc(doc(db, `households/${HOUSEHOLD}/members/partner`), { name: 'Partner' });
    await setDoc(doc(db, `households/${HOUSEHOLD}/transactions/t1`), { description: 'NO FRILLS', amount: 45.67 });
    await setDoc(doc(db, `invites/${CODE}`), { householdId: HOUSEHOLD });
    await setDoc(doc(db, 'users/owner'), { householdId: HOUSEHOLD });
  });
});

describe('creating a household', () => {
  it('works for an approved email', async () => {
    await assertSucceeds(setDoc(doc(approved(), 'households/new1'), newHousehold('approved')));
  });

  it('ignores upper and lower case in the email', async () => {
    const db = as('approved', 'Approved@Example.COM');
    await assertSucceeds(setDoc(doc(db, 'households/new1'), newHousehold('approved')));
  });

  it('is refused for anyone else with a Google account', async () => {
    await assertFails(setDoc(doc(stranger(), 'households/new1'), newHousehold('stranger')));
  });

  it('is refused when the email is not verified', async () => {
    const db = as('approved', 'approved@example.com', false);
    await assertFails(setDoc(doc(db, 'households/new1'), newHousehold('approved')));
  });

  it('is refused when signed out', async () => {
    await assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), 'households/new1'), newHousehold('x')));
  });

  it('is refused when it names someone else as the creator', async () => {
    await assertFails(setDoc(doc(approved(), 'households/new1'), newHousehold('owner')));
  });

  it('is refused for everyone when config/access is missing', async () => {
    await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), 'config/access')));
    await assertFails(setDoc(doc(approved(), 'households/new1'), newHousehold('approved')));
  });
});

describe('config/access', () => {
  it('cannot be read or changed from the app, even by approved people and members', async () => {
    for (const db of [owner(), approved(), stranger()]) {
      await assertFails(getDoc(doc(db, 'config/access')));
      await assertFails(setDoc(doc(db, 'config/access'), { householdCreators: ['stranger@example.com'] }));
      await assertFails(updateDoc(doc(db, 'config/access'), { claudeHouseholds: ['new1'] }));
      await assertFails(deleteDoc(doc(db, 'config/access')));
    }
  });
});

describe('alertKeys', () => {
  it('cannot be read, listed or written from the app, even by members', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'alertKeys/abc'), { householdId: HOUSEHOLD }));
    for (const db of [owner(), approved(), stranger()]) {
      await assertFails(getDoc(doc(db, 'alertKeys/abc')));
      await assertFails(getDocs(collection(db, 'alertKeys')));
      await assertFails(setDoc(doc(db, 'alertKeys/mine'), { householdId: HOUSEHOLD }));
    }
  });
});

describe('a stranger', () => {
  it('cannot see the household, its members or its money', async () => {
    const db = stranger();
    await assertFails(getDoc(doc(db, `households/${HOUSEHOLD}`)));
    await assertFails(getDocs(collection(db, `households/${HOUSEHOLD}/members`)));
    await assertFails(getDocs(collection(db, `households/${HOUSEHOLD}/transactions`)));
    await assertFails(getDoc(doc(db, `households/${HOUSEHOLD}/transactions/t1`)));
  });

  it('cannot change or delete anything in it', async () => {
    const db = stranger();
    await assertFails(setDoc(doc(db, `households/${HOUSEHOLD}/transactions/t2`), { amount: 1 }));
    await assertFails(updateDoc(doc(db, `households/${HOUSEHOLD}`), { name: 'Mine' }));
    await assertFails(deleteDoc(doc(db, `households/${HOUSEHOLD}`)));
  });

  it('cannot join without an invite', async () => {
    await assertFails(setDoc(doc(stranger(), `households/${HOUSEHOLD}/members/stranger`), { joinCode: CODE }));
    await assertFails(join(stranger(), `households/${HOUSEHOLD}/members/stranger`, {}, 'NO-SUCH-INVITE-000000'));
    await assertFails(setDoc(doc(stranger(), `households/${HOUSEHOLD}/members/stranger`), {}));
  });

  it('cannot list households or invites', async () => {
    await assertFails(getDocs(collection(stranger(), 'households')));
    await assertFails(getDocs(collection(stranger(), 'invites')));
    await assertFails(getDocs(collection(stranger(), 'householdInvites')));
  });

  it('cannot read someone else’s user record', async () => {
    await assertFails(getDoc(doc(stranger(), 'users/owner')));
  });
});

describe('old invite codes', () => {
  it('are turned off: they can’t be read, made, or used to join', async () => {
    await assertFails(getDoc(doc(stranger(), `invites/${CODE}`)));
    await assertFails(setDoc(doc(owner(), 'invites/NEWCODE123'), { householdId: HOUSEHOLD }));
    await assertFails(setDoc(doc(stranger(), `households/${HOUSEHOLD}/members/stranger`), { joinCode: CODE }));
  });

  it('can be cleared away by a member', async () => {
    await assertSucceeds(deleteDoc(doc(partner(), `invites/${CODE}`)));
  });
});

describe('making an invite', () => {
  it('works for the owner, for one email, up to 7 days', async () => {
    await assertSucceeds(setDoc(doc(owner(), `householdInvites/${TOKEN}`), invite()));
  });

  it('is refused for a member who isn’t the owner, and for a stranger', async () => {
    await assertFails(setDoc(doc(partner(), `householdInvites/${TOKEN}`), { ...invite(), invitedBy: 'partner' }));
    await assertFails(setDoc(doc(stranger(), `householdInvites/${TOKEN}`), { ...invite(), invitedBy: 'stranger' }));
  });

  it('is refused for longer than 7 days, already expired, or a short token', async () => {
    await assertFails(setDoc(doc(owner(), `householdInvites/${TOKEN}`), invite('stranger@example.com', 8)));
    await assertFails(setDoc(doc(owner(), `householdInvites/${TOKEN}`), invite('stranger@example.com', -1)));
    await assertFails(setDoc(doc(owner(), 'householdInvites/SHORT'), invite()));
  });

  it('is refused with a capitalised or malformed email, or extra fields', async () => {
    await assertFails(setDoc(doc(owner(), `householdInvites/${TOKEN}`), invite('Stranger@Example.com')));
    await assertFails(setDoc(doc(owner(), `householdInvites/${TOKEN}`), invite('not-an-email')));
    await assertFails(setDoc(doc(owner(), `householdInvites/${TOKEN}`), { ...invite(), role: 'owner' }));
  });

  it('can’t be changed once made', async () => {
    await putInvite(TOKEN, invite());
    await assertFails(updateDoc(doc(owner(), `householdInvites/${TOKEN}`), { email: 'other@example.com' }));
  });
});

describe('joining with an invite', () => {
  beforeEach(() => putInvite(TOKEN, invite()));

  it('works for the person it’s for, and then the household can be seen', async () => {
    const db = stranger();
    await assertSucceeds(getDoc(doc(db, `householdInvites/${TOKEN}`)));
    await assertSucceeds(join(db, `households/${HOUSEHOLD}/members/stranger`, { name: 'Stranger' }));
    await assertSucceeds(getDoc(doc(db, `households/${HOUSEHOLD}/transactions/t1`)));
  });

  it('ignores upper and lower case in the signed-in email', async () => {
    const db = as('stranger', 'Stranger@Example.com');
    await assertSucceeds(join(db, `households/${HOUSEHOLD}/members/stranger`, {}));
  });

  it('works once: it must be used up in the same step', async () => {
    const db = stranger();
    await assertFails(setDoc(doc(db, `households/${HOUSEHOLD}/members/stranger`), { inviteToken: TOKEN }));
    await assertSucceeds(join(db, `households/${HOUSEHOLD}/members/stranger`, {}));
    await assertSucceeds(deleteDoc(doc(db, `households/${HOUSEHOLD}/members/stranger`)));
    await assertFails(join(db, `households/${HOUSEHOLD}/members/stranger`, {}));
  });

  it('is refused for anyone else who has the link', async () => {
    const db = approved();
    await assertFails(getDoc(doc(db, `householdInvites/${TOKEN}`)));
    await assertFails(join(db, `households/${HOUSEHOLD}/members/approved`, {}));
    await assertFails(deleteDoc(doc(db, `householdInvites/${TOKEN}`)));
  });

  it('is refused when the email isn’t verified', async () => {
    const db = as('stranger', 'stranger@example.com', false);
    await assertFails(getDoc(doc(db, `householdInvites/${TOKEN}`)));
    await assertFails(join(db, `households/${HOUSEHOLD}/members/stranger`, {}));
  });

  it('is refused once the invite has expired', async () => {
    await putInvite(TOKEN, { ...invite(), expiresAt: inDays(-1) });
    await assertFails(join(stranger(), `households/${HOUSEHOLD}/members/stranger`, {}));
  });

  it('is refused into a different household than the invite’s', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'households/other'), { name: 'Other', createdBy: 'approved' }));
    await assertFails(join(stranger(), 'households/other/members/stranger', {}));
  });

  it('only adds yourself, never someone else', async () => {
    await assertFails(join(stranger(), `households/${HOUSEHOLD}/members/someone`, {}));
  });

  it('pending invites can be listed by the household, not by outsiders', async () => {
    const q = (db: ReturnType<typeof owner>) => getDocs(query(collection(db, 'householdInvites'), where('householdId', '==', HOUSEHOLD)));
    await assertSucceeds(q(partner()));
    await assertFails(q(stranger()));
  });

  it('can be cancelled by the owner, not by another member', async () => {
    await assertFails(deleteDoc(doc(partner(), `householdInvites/${TOKEN}`)));
    await assertSucceeds(deleteDoc(doc(owner(), `householdInvites/${TOKEN}`)));
  });
});

describe('the owner', () => {
  it('can remove a member, who then can’t see anything', async () => {
    await assertSucceeds(deleteDoc(doc(owner(), `households/${HOUSEHOLD}/members/partner`)));
    await assertFails(getDoc(doc(partner(), `households/${HOUSEHOLD}/transactions/t1`)));
  });

  it('can hand ownership to a member, not to an outsider', async () => {
    await assertFails(updateDoc(doc(owner(), `households/${HOUSEHOLD}`), { ownerId: 'stranger' }));
    await assertSucceeds(updateDoc(doc(owner(), `households/${HOUSEHOLD}`), { ownerId: 'partner' }));
    // Now the partner is the owner: the creator can be removed and can't take it back
    await assertSucceeds(deleteDoc(doc(partner(), `households/${HOUSEHOLD}/members/owner`)));
    await assertFails(setDoc(doc(owner(), `households/${HOUSEHOLD}/members/owner`), { name: 'Owner' }));
    await assertFails(getDoc(doc(owner(), `households/${HOUSEHOLD}`)));
    await assertFails(deleteDoc(doc(owner(), `households/${HOUSEHOLD}`)));
  });

  it('can’t leave while the household exists, but can once it’s deleted', async () => {
    await assertFails(deleteDoc(doc(owner(), `households/${HOUSEHOLD}/members/owner`)));
    await assertSucceeds(deleteDoc(doc(owner(), `households/${HOUSEHOLD}/members/partner`)));
    await assertSucceeds(deleteDoc(doc(owner(), `households/${HOUSEHOLD}`)));
    await assertSucceeds(deleteDoc(doc(owner(), `households/${HOUSEHOLD}/members/owner`)));
  });
});

describe('a member who isn’t the owner', () => {
  it('can leave, and the household’s data stays', async () => {
    await assertSucceeds(deleteDoc(doc(partner(), `households/${HOUSEHOLD}/members/partner`)));
    await assertSucceeds(getDoc(doc(owner(), `households/${HOUSEHOLD}/transactions/t1`)));
    await assertFails(getDoc(doc(partner(), `households/${HOUSEHOLD}/transactions/t1`)));
  });

  it('can’t remove anyone else, delete the household or take ownership', async () => {
    await assertFails(deleteDoc(doc(partner(), `households/${HOUSEHOLD}/members/owner`)));
    await assertFails(deleteDoc(doc(partner(), `households/${HOUSEHOLD}`)));
    await assertFails(updateDoc(doc(partner(), `households/${HOUSEHOLD}`), { ownerId: 'partner' }));
  });

  it('can’t invite anyone', async () => {
    await assertFails(setDoc(doc(partner(), `householdInvites/${TOKEN}`), { ...invite(), invitedBy: 'partner' }));
  });
});

describe('email choices', () => {
  it('each person can change their own', async () => {
    await assertSucceeds(updateDoc(doc(partner(), `households/${HOUSEHOLD}/members/partner`), { emails: { weekly: true } }));
  });

  it('no one can change someone else’s', async () => {
    await assertFails(updateDoc(doc(partner(), `households/${HOUSEHOLD}/members/owner`), { emails: { weekly: true } }));
    await assertFails(setDoc(doc(partner(), `households/${HOUSEHOLD}/members/owner`), { name: 'Owner', emails: { summary: false } }));
  });

  it('your own name is yours to change, and no one else’s', async () => {
    await assertSucceeds(updateDoc(doc(partner(), `households/${HOUSEHOLD}/members/partner`), { name: 'Partner B' }));
    await assertFails(updateDoc(doc(partner(), `households/${HOUSEHOLD}/members/owner`), { name: 'Owner B' }));
  });
});

describe('members', () => {
  it('can read and change their household’s data', async () => {
    const db = partner();
    await assertSucceeds(getDoc(doc(db, `households/${HOUSEHOLD}/transactions/t1`)));
    await assertSucceeds(setDoc(doc(db, `households/${HOUSEHOLD}/transactions/t2`), { amount: 12 }));
    await assertSucceeds(updateDoc(doc(db, `households/${HOUSEHOLD}`), { name: 'Our place' }));
  });

  it('cannot take over who created the household', async () => {
    await assertFails(updateDoc(doc(partner(), `households/${HOUSEHOLD}`), { createdBy: 'partner' }));
  });

  it('can read and write only their own user record', async () => {
    await assertSucceeds(getDoc(doc(owner(), 'users/owner')));
    await assertFails(getDoc(doc(partner(), 'users/owner')));
  });
});

describe('paystubs', () => {
  // Paystubs are saved on each person's income (incomeSources), so only their household sees them
  const stub = { id: 's1', frequency: 'biweekly', payDate: '2026-12-18', gross: 3461.54, net: 2400 };
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `households/${HOUSEHOLD}/incomeSources/i1`), { person: 'Owner', amount: 5000, paystubs: [stub] });
    });
  });

  it('can be read and added to by anyone in the household', async () => {
    await assertSucceeds(getDoc(doc(partner(), `households/${HOUSEHOLD}/incomeSources/i1`)));
    await assertSucceeds(updateDoc(doc(partner(), `households/${HOUSEHOLD}/incomeSources/i1`), { paystubs: [stub, { ...stub, id: 's2' }] }));
  });

  it('cannot be seen or changed by anyone outside it', async () => {
    await assertFails(getDoc(doc(stranger(), `households/${HOUSEHOLD}/incomeSources/i1`)));
    await assertFails(getDocs(collection(stranger(), `households/${HOUSEHOLD}/incomeSources`)));
    await assertFails(updateDoc(doc(stranger(), `households/${HOUSEHOLD}/incomeSources/i1`), { paystubs: [] }));
  });
});

describe('roles', () => {
  const admin = () => as('admin', 'admin@example.com');
  const user = () => as('user', 'user@example.com');
  const M = (uid: string) => `households/${HOUSEHOLD}/members/${uid}`;
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, M('admin')), { name: 'Admin', role: 'admin' });
      await setDoc(doc(db, M('user')), { name: 'User', role: 'user' });
      await setDoc(doc(db, `households/${HOUSEHOLD}/cardProfiles/c1`), { cardLabel: 'Visa' });
    });
  });

  it('an admin invites people as admin, member or user, never as owner; a user or member can’t invite', async () => {
    for (const role of ['admin', 'member', 'user']) {
      await assertSucceeds(setDoc(doc(admin(), `householdInvites/${TOKEN}-${role}`), { ...invite(), role, invitedBy: 'admin' }));
    }
    await assertFails(setDoc(doc(admin(), `householdInvites/${TOKEN}-o`), { ...invite(), role: 'owner', invitedBy: 'admin' }));
    const { role: _none, ...noRole } = invite();
    void _none;
    await assertFails(setDoc(doc(admin(), `householdInvites/${TOKEN}-n`), { ...noRole, invitedBy: 'admin' }));
    await assertFails(setDoc(doc(user(), `householdInvites/${TOKEN}`), { ...invite(), invitedBy: 'user' }));
  });

  it('joining gives the invite’s role, and no other', async () => {
    await putInvite(TOKEN, { ...invite(), role: 'user' });
    await assertFails(join(stranger(), M('stranger'), { role: 'admin' }));
    await assertFails(join(stranger(), M('stranger'), {}));
    await assertSucceeds(join(stranger(), M('stranger'), { role: 'user' }));
  });

  it('an admin changes anyone’s role but the owner’s; no one changes their own', async () => {
    await assertFails(updateDoc(doc(user(), M('user')), { role: 'admin' }));
    await assertFails(updateDoc(doc(user(), M('admin')), { role: 'user' }));
    await assertSucceeds(updateDoc(doc(admin(), M('partner')), { role: 'user' }));
    await assertSucceeds(updateDoc(doc(admin(), M('user')), { role: 'admin' }));
    await assertFails(updateDoc(doc(admin(), M('owner')), { role: 'user' }));
    await assertFails(updateDoc(doc(admin(), M('partner')), { role: 'owner' }));
    await assertFails(updateDoc(doc(admin(), M('partner')), { role: 'member', name: 'Renamed' }));
    await assertFails(updateDoc(doc(partner(), M('partner')), { role: 'admin' }));
  });

  it('a member or user can’t change anyone’s role', async () => {
    await assertFails(updateDoc(doc(partner(), M('user')), { role: 'admin' }));
    await assertFails(updateDoc(doc(as('partner', 'partner@example.com'), M('admin')), { role: 'user' }));
  });

  it('an admin removes members and users, not the owner or another admin; the owner removes an admin', async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), M('admin2')), { role: 'admin' }));
    await assertSucceeds(deleteDoc(doc(admin(), M('partner'))));
    await assertSucceeds(deleteDoc(doc(admin(), M('user'))));
    await assertFails(deleteDoc(doc(admin(), M('owner'))));
    await assertFails(deleteDoc(doc(admin(), M('admin2'))));
    await assertSucceeds(deleteDoc(doc(owner(), M('admin2'))));
  });

  it('an admin can delete the household and then clear everyone out; a member or user can’t', async () => {
    await assertFails(deleteDoc(doc(partner(), `households/${HOUSEHOLD}`)));
    await assertFails(deleteDoc(doc(user(), `households/${HOUSEHOLD}`)));
    await assertFails(deleteDoc(doc(admin(), M('owner'))));
    await assertSucceeds(deleteDoc(doc(admin(), `households/${HOUSEHOLD}/transactions/t1`)));
    await assertSucceeds(deleteDoc(doc(admin(), `households/${HOUSEHOLD}`)));
    for (const uid of ['owner', 'partner', 'user', 'admin']) await assertSucceeds(deleteDoc(doc(admin(), M(uid))));
  });

  it('an admin cancels invites; a user can’t', async () => {
    await putInvite(TOKEN, invite());
    await assertFails(deleteDoc(doc(user(), `householdInvites/${TOKEN}`)));
    await assertSucceeds(deleteDoc(doc(admin(), `householdInvites/${TOKEN}`)));
  });

  it('only the owner hands ownership on, and stays on as an admin in the same step', async () => {
    await assertFails(updateDoc(doc(admin(), `households/${HOUSEHOLD}`), { ownerId: 'admin' }));
    const db = owner();
    const batch = writeBatch(db);
    batch.update(doc(db, `households/${HOUSEHOLD}`), { ownerId: 'partner' });
    batch.update(doc(db, M('owner')), { role: 'admin' });
    await assertSucceeds(batch.commit());
    // Now an admin: can't take it back, and the new owner can't be removed
    await assertFails(updateDoc(doc(owner(), `households/${HOUSEHOLD}`), { ownerId: 'owner' }));
    await assertFails(deleteDoc(doc(owner(), M('partner'))));
  });

  it('a user uses the app: purchases, statements and merchant rules, and what an upload learns about a card', async () => {
    const db = user();
    await assertSucceeds(getDoc(doc(db, `households/${HOUSEHOLD}/cardProfiles/c1`)));
    await assertSucceeds(setDoc(doc(db, `households/${HOUSEHOLD}/transactions/t2`), { amount: 12 }));
    await assertSucceeds(updateDoc(doc(db, `households/${HOUSEHOLD}/transactions/t1`), { category: 'Groceries' }));
    await assertSucceeds(deleteDoc(doc(db, `households/${HOUSEHOLD}/transactions/t2`)));
    await assertSucceeds(setDoc(doc(db, `households/${HOUSEHOLD}/statements/s1`), { status: 'in-progress' }));
    await assertSucceeds(setDoc(doc(db, `households/${HOUSEHOLD}/categoryMappings/m1`), { merchantPattern: 'costco', category: 'Groceries' }));
    await assertSucceeds(updateDoc(doc(db, `households/${HOUSEHOLD}/cardProfiles/c1`), { totalsLabels: ['New balance'], 'alertEndings.1234': 'A' }));
    await assertSucceeds(updateDoc(doc(db, M('user')), { emails: { weekly: true } }));
  });

  it('a user can’t change settings: cards, income, bills, budgets or the household’s', async () => {
    const db = user();
    const H = `households/${HOUSEHOLD}`;
    await assertFails(updateDoc(doc(db, `${H}/cardProfiles/c1`), { cardLabel: 'Mine' }));
    await assertFails(setDoc(doc(db, `${H}/cardProfiles/c2`), { cardLabel: 'New' }));
    await assertFails(deleteDoc(doc(db, `${H}/cardProfiles/c1`)));
    await assertFails(setDoc(doc(db, `${H}/incomeSources/i1`), { person: 'User', amount: 1 }));
    await assertFails(setDoc(doc(db, `${H}/fixedExpenses/f1`), { name: 'Rent', amount: 1 }));
    await assertFails(setDoc(doc(db, `${H}/budgetGoals/b1`), { category: 'Dining', monthlyAmount: 1 }));
    await assertFails(updateDoc(doc(db, H), { monthBasis: 'paid' }));
    await assertFails(updateDoc(doc(db, H), { customCategories: [] }));
  });

  it('a member and an admin change settings', async () => {
    for (const db of [partner(), admin()]) {
      await assertSucceeds(updateDoc(doc(db, `households/${HOUSEHOLD}/cardProfiles/c1`), { cardLabel: 'Ours' }));
      await assertSucceeds(setDoc(doc(db, `households/${HOUSEHOLD}/budgetGoals/b1`), { category: 'Dining', monthlyAmount: 100 }));
      await assertSucceeds(updateDoc(doc(db, `households/${HOUSEHOLD}`), { monthBasis: 'paid' }));
    }
  });

  it('nothing outside the known parts of a household can be written, by anyone in it', async () => {
    await assertFails(setDoc(doc(owner(), `households/${HOUSEHOLD}/somethingElse/x`), { a: 1 }));
  });
});

describe('Claude’s daily count (usage)', () => {
  const USAGE = `households/${HOUSEHOLD}/usage/2026-12-10`;
  beforeEach(async () => {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), USAGE), { day: '2026-12-10', read: 3 }));
  });

  it('members can see it, a stranger can’t', async () => {
    await assertSucceeds(getDoc(doc(partner(), USAGE)));
    await assertFails(getDoc(doc(stranger(), USAGE)));
  });

  it('nobody can change it from the app, not even the owner: only the server counts', async () => {
    await assertFails(setDoc(doc(owner(), USAGE), { day: '2026-12-10', read: 0 }));
    await assertFails(updateDoc(doc(owner(), USAGE), { read: 0 }));
    await assertFails(setDoc(doc(partner(), `households/${HOUSEHOLD}/usage/2026-12-11`), { read: 0 }));
  });

  it('whoever can delete the household can clear it; a member can’t', async () => {
    await assertFails(deleteDoc(doc(partner(), USAGE)));
    await assertSucceeds(deleteDoc(doc(owner(), USAGE)));
  });
});
