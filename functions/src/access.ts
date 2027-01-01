import { HttpsError } from 'firebase-functions/v2/https';
import type { Firestore } from 'firebase-admin/firestore';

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
    throw new HttpsError('permission-denied', 'This household can’t use Claude');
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
