/**
 * The alert intake against the Firestore emulator (npm run test:rules), with Claude replaced by a stub.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { createAlertKey, disconnectAlerts, householdForKey, ingestAlertEmail, type AlertEmail, type ReadAlert } from './alertIngest';

let app: App;
let db: Firestore;
const HID = 'house1';

const read = (over: Partial<ReadAlert> = {}) => async (): Promise<ReadAlert> => ({
  kind: 'purchase', amount: 12.34, merchant: 'COSTCO WHOLESALE W534', date: '', cardEnding: '', category: 'Shopping - General', ...over,
});
let n = 0;
const email = (over: Partial<AlertEmail> = {}): AlertEmail => ({
  id: `msg-${++n}`, date: '2026-12-10T17:00:00Z', from: 'BMO <alerts@bmo.com>', subject: 'Transaction alert', text: 'A purchase was made', ...over,
});

beforeEach(async () => {
  if (!app) {
    app = initializeApp({ projectId: 'demo-spending-tracker' }, `alerts-${Date.now()}`);
    db = getFirestore(app);
  }
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-spending-tracker/databases/(default)/documents`, { method: 'DELETE' });
  await db.doc('config/access').set({ claudeHouseholds: [HID] });
  await db.doc(`households/${HID}`).set({ name: 'Test' });
  await db.doc(`households/${HID}/cardProfiles/card1`).set({ bankName: 'BMO', cardLabel: 'World Elite', cardholders: ['A', 'B'] });
  await db.doc(`households/${HID}/categoryMappings/m1`).set({ merchantPattern: 'costco', category: 'Groceries' });
  await db.doc(`households/${HID}/statements/s1`).set({ status: 'finalized', cardProfileId: 'card1', statementDate: '2026-12-03', periodStart: '2026-11-04', periodEnd: '2026-12-03' });
});

afterAll(async () => { if (app) await deleteApp(app); });

describe('ingestAlertEmail', () => {
  it('adds a purchase to an in-progress statement for the card’s current cycle', async () => {
    const result = await ingestAlertEmail(db, HID, email(), read());
    expect(result.status).toBe('added');
    const stmt = await db.doc(`households/${HID}/statements/live_card1_2026-12-04`).get();
    expect(stmt.data()).toMatchObject({ status: 'in-progress', periodStart: '2026-12-04', periodEnd: '2027-01-03', cardProfileId: 'card1' });
    const txn = (await db.collection(`households/${HID}/transactions`).get()).docs[0].data();
    expect(txn).toMatchObject({
      statementId: 'live_card1_2026-12-04', transDate: '2026-12-10', amount: 12.34, isCredit: false,
      category: 'Groceries', confirmed: true, source: 'alert', cardProfileId: 'card1',
    });
  });

  it('counts the same email once, and puts a second purchase in the same statement', async () => {
    const first = email();
    await ingestAlertEmail(db, HID, first, read());
    expect((await ingestAlertEmail(db, HID, first, read())).status).toBe('duplicate');
    await ingestAlertEmail(db, HID, email(), read({ merchant: 'SHELL', amount: 50, category: 'Gas & Fuel' }));
    const txns = (await db.collection(`households/${HID}/transactions`).get()).docs.map((d) => d.data());
    expect(txns).toHaveLength(2);
    expect(new Set(txns.map((t) => t.statementId))).toEqual(new Set(['live_card1_2026-12-04']));
    expect(txns.find((t) => t.description === 'SHELL')).toMatchObject({ category: 'Gas & Fuel', confirmed: false });
  });

  it('ignores emails that aren’t purchases, or aren’t from BMO', async () => {
    expect((await ingestAlertEmail(db, HID, email(), read({ kind: 'other', amount: 0 }))).status).toBe('ignored');
    expect((await ingestAlertEmail(db, HID, email({ from: 'Someone <x@bmo.com.evil.io>' }), read())).status).toBe('not-bmo');
    expect((await db.collection(`households/${HID}/transactions`).get()).size).toBe(0);
  });

  it('adds nothing while switched off in Settings', async () => {
    await db.doc(`households/${HID}`).set({ alerts: { off: true } }, { merge: true });
    expect((await ingestAlertEmail(db, HID, email(), read())).status).toBe('off');
    expect((await db.collection(`households/${HID}/transactions`).get()).size).toBe(0);
    await db.doc(`households/${HID}`).set({ alerts: { off: false } }, { merge: true });
    expect((await ingestAlertEmail(db, HID, email(), read())).status).toBe('added');
  });

  it('skips a late alert for a purchase already on a statement', async () => {
    const result = await ingestAlertEmail(db, HID, email({ date: '2026-12-02T17:00:00Z' }), read());
    expect(result.status).toBe('already-on-statement');
  });

  it('names the cardholder from the card digits once they’re set', async () => {
    await db.doc(`households/${HID}/cardProfiles/card1`).set({ alertEndings: { '1234': 'B' } }, { merge: true });
    await ingestAlertEmail(db, HID, email(), read({ cardEnding: '1234' }));
    const txn = (await db.collection(`households/${HID}/transactions`).get()).docs[0].data();
    expect(txn).toMatchObject({ cardholder: 'B', cardEnding: '1234' });
    expect((await db.doc(`households/${HID}`).get()).get('alerts.endingsSeen')).toEqual(['1234']);
  });

  it('lets the script retry when reading the email fails', async () => {
    const e = email();
    await expect(ingestAlertEmail(db, HID, e, async () => { throw new Error('Claude is busy'); })).rejects.toThrow();
    expect((await ingestAlertEmail(db, HID, e, read())).status).toBe('added');
  });
});

describe('connection keys', () => {
  it('work until replaced or disconnected, and only for approved households', async () => {
    await db.doc(`households/${HID}/members/uid1`).set({ name: 'A' });
    const key = await createAlertKey(db, HID, 'uid1');
    expect(await householdForKey(db, key)).toBe(HID);
    const newer = await createAlertKey(db, HID, 'uid1');
    expect(await householdForKey(db, key)).toBeNull();
    expect(await householdForKey(db, newer)).toBe(HID);
    await db.doc('config/access').set({ claudeHouseholds: [] });
    expect(await householdForKey(db, newer)).toBeNull();
    await db.doc('config/access').set({ claudeHouseholds: [HID] });
    await disconnectAlerts(db, HID);
    expect(await householdForKey(db, newer)).toBeNull();
  });

  it('stop working once whoever made them leaves or is removed', async () => {
    await db.doc(`households/${HID}/members/uid1`).set({ name: 'A' });
    const key = await createAlertKey(db, HID, 'uid1');
    expect(await householdForKey(db, key)).toBe(HID);
    await db.doc(`households/${HID}/members/uid1`).delete();
    expect(await householdForKey(db, key)).toBeNull();
  });
});
