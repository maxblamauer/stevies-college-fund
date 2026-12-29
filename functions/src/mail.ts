import { getAuth } from 'firebase-admin/auth';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { torontoDay } from './alerts';
import { reminderDue, renderReminder } from './reminder';
import { createTransport } from 'nodemailer';
import {
  buildSummary, monthToSend, prevMonth, renderSummary, statementMonth,
  type MonthBasis, type SummaryStatement, type SummaryTxn,
} from './summary';

export const APP_URL = 'https://maxblamauer.github.io/stevies-college-fund/';

export interface MailLogin {
  user: string;
  appPassword: string;
}

/** Households that may use the server features: config/access.claudeHouseholds. */
export async function approvedHouseholds(db: Firestore): Promise<string[]> {
  const access = await db.doc('config/access').get();
  const list = access.get('claudeHouseholds');
  return Array.isArray(list) ? list.filter((h): h is string => typeof h === 'string') : [];
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** Each member's verified sign-in address, not the member doc (which any member can edit) */
async function memberEmails(uids: string[]): Promise<string[]> {
  const emails: string[] = [];
  if (uids.length === 0) return emails;
  const { users } = await getAuth().getUsers(uids.slice(0, 100).map((uid) => ({ uid })));
  for (const u of users) if (u.email && u.emailVerified && !u.disabled) emails.push(u.email);
  return emails;
}

async function loadHousehold(db: Firestore, householdId: string) {
  const ref = db.doc(`households/${householdId}`);
  const [household, statementSnap, memberSnap] = await Promise.all([
    ref.get(),
    ref.collection('statements').get(),
    ref.collection('members').get(),
  ]);
  const statements: SummaryStatement[] = statementSnap.docs
    .filter((d) => d.get('status') !== 'in-progress' && typeof d.get('statementDate') === 'string')
    .map((d) => {
      const uploadedAt = d.get('uploadedAt');
      return {
        id: d.id,
        statementDate: d.get('statementDate'),
        periodStart: str(d.get('periodStart')),
        periodEnd: str(d.get('periodEnd')),
        uploadedAt: uploadedAt && typeof uploadedAt.toMillis === 'function' ? uploadedAt.toMillis() : undefined,
      };
    });
  const emails = await memberEmails(memberSnap.docs.map((d) => d.id));
  const custom = household.get('customCategories');
  return {
    ref,
    enabled: household.get('summaryEmail') === true,
    lastSent: str(household.get('summaryLastSent')),
    basis: (household.get('monthBasis') === 'paid' ? 'paid' : 'spent') as MonthBasis,
    customCategories: Array.isArray(custom)
      ? custom.filter((c) => c && typeof c.name === 'string').map((c) => ({ name: c.name as string, parent: str(c.parent) ?? null }))
      : [],
    statements,
    emails,
  };
}

type Household = Awaited<ReturnType<typeof loadHousehold>>;

/** The month's statements and the three before, for comparisons */
async function loadTransactions(db: Firestore, h: Household, statementIds: string[]): Promise<SummaryTxn[]> {
  const out: SummaryTxn[] = [];
  for (let i = 0; i < statementIds.length; i += 30) {
    const snap = await h.ref.collection('transactions').where('statementId', 'in', statementIds.slice(i, i + 30)).get();
    for (const d of snap.docs) {
      const amount = Number(d.get('amount'));
      if (!Number.isFinite(amount)) continue;
      out.push({
        statementId: d.get('statementId'),
        transDate: str(d.get('transDate')) ?? '',
        amount,
        category: str(d.get('category')) ?? 'Other',
        description: str(d.get('description')) ?? '',
        isCredit: d.get('isCredit') === true,
        reimbursed: d.get('reimbursed') === true,
        partialPayAmount: typeof d.get('partialPayAmount') === 'number' ? d.get('partialPayAmount') : undefined,
      });
    }
  }
  return out;
}

async function composeFor(db: Firestore, h: Household, month: string) {
  const wanted = new Set([month]);
  let m = month;
  for (let i = 0; i < 3; i++) { m = prevMonth(m); wanted.add(m); }
  const ids = h.statements.filter((s) => wanted.has(statementMonth(s, h.basis))).map((s) => s.id);
  const txns = await loadTransactions(db, h, ids);
  const summary = buildSummary({ month, statements: h.statements, txns, basis: h.basis, customCategories: h.customCategories });
  return renderSummary(summary, APP_URL);
}

async function send(login: MailLogin, to: string[], mail: { subject: string; text: string; html: string }) {
  const transport = createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user: login.user, pass: login.appPassword },
  });
  await transport.sendMail({ from: login.user, to, subject: mail.subject, text: mail.text, html: mail.html });
}

/**
 * The daily check: every approved household with the summary turned on gets one email per month,
 * once that month's statements have settled. Returns what was sent, for the logs.
 */
export async function sendDueSummaries(db: Firestore, login: MailLogin, now = Date.now()): Promise<string[]> {
  const sent: string[] = [];
  for (const householdId of await approvedHouseholds(db)) {
    try {
      const h = await loadHousehold(db, householdId);
      if (!h.enabled || h.emails.length === 0) continue;
      const month = monthToSend(h.statements, h.basis, h.lastSent, now);
      if (!month) continue;
      const mail = await composeFor(db, h, month);
      // Mark it first: a retry after a half-finished run should skip, not send twice
      await h.ref.update({ summaryLastSent: month });
      await send(login, h.emails, mail);
      sent.push(`${householdId} ${month}`);
    } catch (err) {
      console.error('Monthly summary failed for', householdId, err);
    }
  }
  return sent;
}

/** The newest month's summary, as it would be sent, for the preview in Settings. */
export async function previewSummary(db: Firestore, householdId: string) {
  const h = await loadHousehold(db, householdId);
  const month = monthToSend(h.statements, h.basis, undefined, Number.MAX_SAFE_INTEGER);
  if (!month) return null;
  const mail = await composeFor(db, h, month);
  return { month, subject: mail.subject, html: mail.html, recipients: h.emails.length };
}

/** "Send me a test summary": the newest month, to the person who asked only. */
export async function sendTestSummary(db: Firestore, login: MailLogin, householdId: string, email: string): Promise<string | null> {
  const h = await loadHousehold(db, householdId);
  const month = monthToSend(h.statements, h.basis, undefined, Number.MAX_SAFE_INTEGER);
  if (!month) return null;
  const mail = await composeFor(db, h, month);
  await send(login, [email], { ...mail, subject: `[Test] ${mail.subject}` });
  return month;
}

/**
 * The daily check for cycle-end reminders: each in-progress statement (built from purchase alerts)
 * whose cycle ended in the last week gets one email to the household, unless it's turned off.
 */
export async function sendCycleReminders(db: Firestore, login: MailLogin, now = new Date()): Promise<string[]> {
  const sent: string[] = [];
  const today = torontoDay(now);
  for (const householdId of await approvedHouseholds(db)) {
    try {
      const ref = db.doc(`households/${householdId}`);
      const household = await ref.get();
      if (household.get('cycleReminder') === false) continue;
      const live = await ref.collection('statements').where('status', '==', 'in-progress').get();
      const due = live.docs.filter((d) => {
        const periodStart = str(d.get('periodStart'));
        const periodEnd = str(d.get('periodEnd'));
        return periodStart && periodEnd && reminderDue({ periodStart, periodEnd, remindedAt: d.get('remindedAt') }, today);
      });
      if (due.length === 0) continue;
      const emails = await memberEmails((await ref.collection('members').get()).docs.map((d) => d.id));
      if (emails.length === 0) continue;
      for (const stmt of due) {
        const txns = await ref.collection('transactions').where('statementId', '==', stmt.id).get();
        const purchases = txns.docs.filter((t) => t.get('isCredit') !== true);
        const profileId = str(stmt.get('cardProfileId'));
        const profile = profileId ? await ref.collection('cardProfiles').doc(profileId).get() : null;
        const mail = renderReminder({
          periodStart: stmt.get('periodStart'),
          periodEnd: stmt.get('periodEnd'),
          purchases: purchases.length,
          toReview: purchases.filter((t) => t.get('confirmed') !== true).length,
          cardName: str(profile?.get('cardLabel')),
        }, APP_URL);
        // Mark it first: a retry after a half-finished run should skip, not send twice
        await stmt.ref.update({ remindedAt: FieldValue.serverTimestamp() });
        await send(login, emails, mail);
        sent.push(`${householdId} ${stmt.id}`);
      }
    } catch (err) {
      console.error('Cycle reminder failed for', householdId, err);
    }
  }
  return sent;
}
