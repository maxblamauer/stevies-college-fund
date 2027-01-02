import { HttpsError } from 'firebase-functions/v2/https';
import type { Firestore } from 'firebase-admin/firestore';
import { torontoDay } from './alerts';

/**
 * Only people in an approved household may use the Claude functions (they spend your Anthropic
 * credits). Anyone with a Google account can sign in, so being in *a* household is not enough: it must
 * be listed in config/access.claudeHouseholds, which only the Firebase console can change. If that list
 * is missing, nobody is allowed. Returns the caller's household ID.
 */
export async function requireApprovedMember(db: Firestore, uid: string | undefined, opts: { setUp?: boolean } = {}): Promise<string> {
  if (!uid) throw new HttpsError('unauthenticated', 'Must be signed in');
  const user = await db.doc(`users/${uid}`).get();
  const householdId = user.get('householdId');
  if (typeof householdId !== 'string' || !householdId) throw new HttpsError('permission-denied', 'Join a household first');

  const access = await db.doc('config/access').get();
  const allowed = access.get('claudeHouseholds');
  if (!Array.isArray(allowed) || !allowed.includes(householdId)) {
    throw new HttpsError('permission-denied', 'Reading with Claude isn’t turned on for this household yet. Ask whoever runs the app to turn it on.');
  }

  // users/{uid} is written by the user, so check the household really has them. Membership only: a creator
  // who has handed the household on and left is no longer in it (the creator's membership is made with it)
  const member = await db.doc(`households/${householdId}/members/${uid}`).get();
  if (!member.exists) throw new HttpsError('permission-denied', 'Not a member of this household');

  // Settings (card alerts, paystubs) are for everyone but a user: the same as the security rules' canSetUp
  if (opts.setUp && member.get('role') === 'user') {
    const household = await db.doc(`households/${householdId}`).get();
    const owner = household.get('ownerId') ?? household.get('createdBy');
    if (owner !== uid) throw new HttpsError('permission-denied', 'Only the owner, admins and members can change settings. Ask one of them.');
  }
  return householdId;
}

/**
 * Whether this person may create a household: a verified Google email listed in
 * config/access.householdCreators, the same test as the security rules' approvedToCreate. Only ever
 * answers for the caller's own email, so the list itself stays private.
 */
export async function mayCreateHousehold(db: Firestore, email: unknown, verified: boolean): Promise<boolean> {
  if (!verified || typeof email !== 'string' || !email) return false;
  const creators = (await db.doc('config/access').get()).get('householdCreators');
  return Array.isArray(creators) && creators.includes(email);
}

/**
 * Claude reads a household may make in a day (Toronto time), so a mistake or a misbehaving upload can't run up
 * the Anthropic bill. Far above normal use: a few statements, screenshots and paystubs a month, and one alert
 * per card purchase. read: statements, screenshots, paystubs and card setup. alert: purchase alert emails.
 */
export const CLAUDE_DAILY_LIMITS = { read: 40, alert: 150 } as const;
export type ClaudeUse = keyof typeof CLAUDE_DAILY_LIMITS;

/** Count one Claude read for the household, or refuse it once today's limit is reached. The count lives in
 * households/{id}/usage/{day}, which the security rules let members read but never write. */
export async function useClaude(db: Firestore, householdId: string, kind: ClaudeUse, now = new Date()): Promise<void> {
  const day = torontoDay(now);
  const ref = db.doc(`households/${householdId}/usage/${day}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const used = Number(snap.get(kind) ?? 0);
    if (used >= CLAUDE_DAILY_LIMITS[kind]) {
      throw new HttpsError('resource-exhausted', kind === 'alert'
        ? 'Today’s limit for purchase alerts is reached. They’ll be added tomorrow.'
        : 'Today’s limit for reading with Claude is reached. Try again tomorrow.');
    }
    tx.set(ref, { day, [kind]: used + 1 }, { merge: true });
  });
}
