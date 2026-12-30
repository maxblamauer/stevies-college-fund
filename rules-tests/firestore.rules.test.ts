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
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';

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

const newHousehold = (createdBy: string) => ({ name: 'Home', createdBy, inviteCode: 'ZXCVBNMASD' });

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

  it('cannot join without the invite code', async () => {
    await assertFails(setDoc(doc(stranger(), `households/${HOUSEHOLD}/members/stranger`), { joinCode: 'WRONGCODE1' }));
    await assertFails(setDoc(doc(stranger(), `households/${HOUSEHOLD}/members/stranger`), {}));
  });

  it('cannot list households or invite codes', async () => {
    await assertFails(getDocs(collection(stranger(), 'households')));
    await assertFails(getDocs(collection(stranger(), 'invites')));
  });

  it('cannot read someone else’s user record', async () => {
    await assertFails(getDoc(doc(stranger(), 'users/owner')));
  });
});

describe('joining with the invite code', () => {
  it('works, and then the household can be seen', async () => {
    const db = stranger();
    await assertSucceeds(getDoc(doc(db, `invites/${CODE}`)));
    await assertSucceeds(setDoc(doc(db, `households/${HOUSEHOLD}/members/stranger`), { joinCode: CODE }));
    await assertSucceeds(getDoc(doc(db, `households/${HOUSEHOLD}/transactions/t1`)));
  });

  it('only adds yourself, never someone else', async () => {
    await assertFails(setDoc(doc(stranger(), `households/${HOUSEHOLD}/members/someone`), { joinCode: CODE }));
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

  it('other changes to a member still work as before', async () => {
    await assertSucceeds(updateDoc(doc(partner(), `households/${HOUSEHOLD}/members/owner`), { name: 'Owner B' }));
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
