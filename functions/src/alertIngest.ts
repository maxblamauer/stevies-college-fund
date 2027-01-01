/**
 * Purchases from BMO alert emails, sent by a script in the household's own Gmail.
 * Each one lands in an in-progress statement for its card's current billing cycle; uploading the
 * real statement later replaces it (see src/lib/reconcile.ts).
 */
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { approvedHouseholds } from './mail';
import { BUILT_IN_CATEGORIES } from './categories';
import { addDays, alertText, categoryFromMappings, cycleFor, hashKey, isBmoSender, newAlertKey, torontoDay } from './alerts';

export interface AlertEmail {
  /** Gmail's message id, so the same email is never counted twice */
  id: string;
  /** When it arrived, ISO */
  date: string;
  from: string;
  subject: string;
  text: string;
}

/** What Claude reads from one email */
export interface ReadAlert {
  kind: 'purchase' | 'refund' | 'other';
  amount: number;
  merchant: string;
  /** YYYY-MM-DD when the email says, else '' */
  date: string;
  /** Last four digits of the card when the email shows them, else '' */
  cardEnding: string;
  /** Best guess from the categories offered */
  category: string;
}

export type AlertReader = (text: string, categories: string[]) => Promise<ReadAlert>;

export type IngestResult =
  | { status: 'added'; transactionId: string }
  | { status: 'duplicate' | 'ignored' | 'not-bmo' | 'already-on-statement' | 'no-card' | 'off' };

/* ── Connecting a Gmail script ── */

/** A new key for this household, replacing any old one. Returned once; only its hash is kept. */
export async function createAlertKey(db: Firestore, householdId: string, uid: string): Promise<string> {
  const key = newAlertKey();
  const old = await db.collection('alertKeys').where('householdId', '==', householdId).get();
  const batch = db.batch();
  for (const d of old.docs) batch.delete(d.ref);
  batch.set(db.doc(`alertKeys/${hashKey(key)}`), { householdId, createdBy: uid, createdAt: FieldValue.serverTimestamp() });
  batch.set(db.doc(`households/${householdId}`), { alerts: { connectedAt: FieldValue.serverTimestamp(), connectedBy: uid } }, { merge: true });
  await batch.commit();
  return key;
}

export async function disconnectAlerts(db: Firestore, householdId: string): Promise<void> {
  const old = await db.collection('alertKeys').where('householdId', '==', householdId).get();
  const batch = db.batch();
  for (const d of old.docs) batch.delete(d.ref);
  batch.update(db.doc(`households/${householdId}`), { alerts: FieldValue.delete() });
  await batch.commit();
}

/** The household a key belongs to, if it's a current key of an approved household. */
export async function householdForKey(db: Firestore, key: string): Promise<string | null> {
  const snap = await db.doc(`alertKeys/${hashKey(key)}`).get();
  const householdId = snap.get('householdId');
  if (typeof householdId !== 'string') return null;
  if (!(await approvedHouseholds(db)).includes(householdId)) return null;
  // Only while whoever made it is still in the household: removing someone stops their key
  const by = snap.get('createdBy');
  if (typeof by !== 'string' || !(await db.doc(`households/${householdId}/members/${by}`).get()).exists) return null;
  return householdId;
}

/* ── One email ── */

const str = (v: unknown) => (typeof v === 'string' ? v : '');

export async function ingestAlertEmail(db: Firestore, householdId: string, email: AlertEmail, read: AlertReader): Promise<IngestResult> {
  // Only BMO's emails; the script searches for them, but never trust the sender
  if (!isBmoSender(email.from)) return { status: 'not-bmo' };

  const household = db.doc(`households/${householdId}`);
  // Switched off in Settings: drop it, and don't remember it, so nothing is added while it's off
  if ((await household.get()).get('alerts.off') === true) return { status: 'off' };
  const seen = household.collection('alertEmails').doc(hashKey(email.id).slice(0, 32));
  try {
    await seen.create({ receivedAt: email.date, createdAt: FieldValue.serverTimestamp() });
  } catch {
    return { status: 'duplicate' };
  }
  try {
    return await addPurchase(db, householdId, email, read, seen);
  } catch (err) {
    // Forget it was seen, so the script's next try isn't skipped as a duplicate
    await seen.delete().catch(() => undefined);
    throw err;
  }
}

async function addPurchase(
  db: Firestore,
  householdId: string,
  email: AlertEmail,
  read: AlertReader,
  seen: FirebaseFirestore.DocumentReference,
): Promise<IngestResult> {
  const household = db.doc(`households/${householdId}`);
  const [householdSnap, profilesSnap, mappingsSnap] = await Promise.all([
    household.get(),
    household.collection('cardProfiles').get(),
    household.collection('categoryMappings').get(),
  ]);
  const custom = householdSnap.get('customCategories');
  const categories = [
    ...BUILT_IN_CATEGORIES.filter((c) => c !== 'Payment' && c !== 'Cashback'),
    ...(Array.isArray(custom) ? custom.map((c) => str(c?.name)).filter(Boolean) : []),
  ];

  const alert = await read(alertText(email.subject, email.text), categories);
  if (alert.kind !== 'purchase' || !(alert.amount > 0)) {
    await seen.update({ result: alert.kind === 'refund' ? 'refund' : 'ignored' });
    return { status: 'ignored' };
  }

  // Which card: one whose alert digits match, else the household's only BMO card
  const profiles = profilesSnap.docs;
  const ending = /^\d{4}$/.test(alert.cardEnding) ? alert.cardEnding : '';
  const byEnding = ending ? profiles.find((p) => ending in (p.get('alertEndings') ?? {})) : undefined;
  const bmo = profiles.filter((p) => /bmo|montreal/i.test(str(p.get('bankName'))));
  const profile = byEnding ?? (bmo.length === 1 ? bmo[0] : profiles.length === 1 ? profiles[0] : undefined);
  if (ending) await household.set({ alerts: { endingsSeen: FieldValue.arrayUnion(ending) } }, { merge: true });
  if (!profile) {
    await seen.update({ result: 'no-card' });
    return { status: 'no-card' };
  }
  const cardholder = ending ? str((profile.get('alertEndings') ?? {})[ending]) : '';

  // The day it happened: the email's own date if it gives one close to arrival, else the day it arrived
  const arrived = torontoDay(new Date(email.date));
  const day = /^\d{4}-\d{2}-\d{2}$/.test(alert.date) && alert.date <= arrived && alert.date >= addDays(arrived, -7) ? alert.date : arrived;

  // The billing cycle, from the card's last real statement
  const stmts = await household.collection('statements').where('cardProfileId', '==', profile.id).get();
  const lastEnd = stmts.docs
    .filter((s) => s.get('status') !== 'in-progress')
    .map((s) => str(s.get('periodEnd')))
    .filter(Boolean)
    .sort()
    .pop() ?? null;
  const cycle = cycleFor(lastEnd, day);
  if (!cycle) {
    await seen.update({ result: 'already-on-statement' });
    return { status: 'already-on-statement' };
  }

  // One in-progress statement per card and cycle; a fixed id so two alerts at once can't make two
  const statement = household.collection('statements').doc(`live_${profile.id}_${cycle.periodStart}`);
  await statement.set({
    status: 'in-progress',
    source: 'alerts',
    filename: 'BMO purchase alerts',
    statementDate: cycle.periodEnd,
    periodStart: cycle.periodStart,
    periodEnd: cycle.periodEnd,
    totalBalance: 0,
    cardProfileId: profile.id,
    uploadedAt: FieldValue.serverTimestamp(),
  }, { merge: true });

  const mapped = categoryFromMappings(alert.merchant, mappingsSnap.docs.map((d) => ({ merchantPattern: str(d.get('merchantPattern')), category: str(d.get('category')) })));
  const category = mapped ?? (categories.includes(alert.category) ? alert.category : 'Other');
  const txn = household.collection('transactions').doc(`alert_${seen.id}`);
  await txn.set({
    statementId: statement.id,
    transDate: day,
    postingDate: day,
    description: alert.merchant.trim().slice(0, 120) || 'Card purchase',
    amount: Math.round(alert.amount * 100) / 100,
    isCredit: false,
    cardholder,
    category,
    confirmed: mapped !== null,
    source: 'alert',
    cardProfileId: profile.id,
    ...(ending ? { cardEnding: ending } : {}),
  });
  await Promise.all([
    seen.update({ result: 'added', transactionId: txn.id }),
    household.set({ alerts: { lastReceivedAt: FieldValue.serverTimestamp() } }, { merge: true }),
  ]);
  return { status: 'added', transactionId: txn.id };
}

/** Check what the script sent; anything malformed is the script's mistake. */
export function readAlertEmail(body: unknown): AlertEmail {
  const b = (body ?? {}) as Record<string, unknown>;
  const ok = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max;
  if (!ok(b.id, 200) || !ok(b.date, 40) || !ok(b.from, 300) || typeof b.subject !== 'string' || b.subject.length > 500 || !ok(b.text, 50000)) {
    throw new HttpsError('invalid-argument', 'Expected id, date, from, subject and text');
  }
  if (Number.isNaN(Date.parse(b.date as string))) throw new HttpsError('invalid-argument', 'date must be an ISO date');
  return { id: b.id as string, date: b.date as string, from: b.from as string, subject: b.subject as string, text: b.text as string };
}
