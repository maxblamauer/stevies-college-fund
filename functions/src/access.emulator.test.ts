/**
 * The daily Claude limit against the Firestore emulator.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { CLAUDE_DAILY_LIMITS, useClaude } from './access';

let app: App;
let db: Firestore;
// Its own household, cleared alone: other test files share the emulator and run alongside
const HID = 'usage-test-house';
const NOON = new Date('2026-12-10T17:00:00Z');

beforeEach(async () => {
  if (!app) {
    app = initializeApp({ projectId: 'demo-spending-tracker' }, `access-${Date.now()}`);
    db = getFirestore(app);
  }
  await db.recursiveDelete(db.doc(`households/${HID}`));
});

afterAll(async () => { if (app) await deleteApp(app); });

describe('useClaude', () => {
  it('counts each read for the household’s day, in Toronto time', async () => {
    await useClaude(db, HID, 'read', NOON);
    await useClaude(db, HID, 'alert', NOON);
    await useClaude(db, HID, 'alert', NOON);
    expect((await db.doc(`households/${HID}/usage/2026-12-10`).get()).data()).toEqual({ day: '2026-12-10', read: 1, alert: 2 });
    // 11 p.m. in Toronto is already the next day in UTC, but still the same day here
    await useClaude(db, HID, 'read', new Date('2026-12-11T04:00:00Z'));
    expect((await db.doc(`households/${HID}/usage/2026-12-10`).get()).get('read')).toBe(2);
  });

  it('refuses once the day’s limit is reached, and starts again the next day', async () => {
    await db.doc(`households/${HID}/usage/2026-12-10`).set({ day: '2026-12-10', read: CLAUDE_DAILY_LIMITS.read });
    await expect(useClaude(db, HID, 'read', NOON)).rejects.toMatchObject({ code: 'resource-exhausted' });
    // Alerts have their own limit
    await expect(useClaude(db, HID, 'alert', NOON)).resolves.toBeUndefined();
    await expect(useClaude(db, HID, 'read', new Date('2026-12-11T17:00:00Z'))).resolves.toBeUndefined();
  });
});
