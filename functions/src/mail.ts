import { getAuth } from 'firebase-admin/auth';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { addDays, torontoDay } from './alerts';
import { reminderDue, renderReminder } from './reminder';
import {
  alertsQuiet, budgetForecasts, budgetLevels, budgetNews, projectTotal, largePurchaseThreshold, overdueReimbursements, renderAlertsQuiet, renderBudget,
  renderLargePurchase, renderReimbursements, renderSubscriptions, renderWeekly, renderYearReview, subscriptionChanges, wantsEmail,
  type EmailKind, type Mail, type Spend,
} from './notices';
import { createTransport } from 'nodemailer';
import {
  buildSummary, groupLookup, monthToSend, prevMonth, renderSummary, statementMonth,
  type MonthBasis, type SummaryStatement, type SummaryTxn,
} from './summary';
import { buildYearReview, fixedInMonth, REVIEW_MIN_MONTHS, reviewAmount, yearToReview } from './yearReview';
import { incomeInMonth, readChanges, readPaystubs } from './payroll';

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
async function memberEmails(uids: string[]): Promise<Map<string, string>> {
  const emails = new Map<string, string>();
  if (uids.length === 0) return emails;
  const { users } = await getAuth().getUsers(uids.slice(0, 100).map((uid) => ({ uid })));
  for (const u of users) if (u.email && u.emailVerified && !u.disabled) emails.set(u.uid, u.email);
  return emails;
}

/** Who in a household gets which email: each person's own choice (see wantsEmail) */
async function audience(ref: FirebaseFirestore.DocumentReference, household: FirebaseFirestore.DocumentSnapshot) {
  const members = await ref.collection('members').get();
  const addresses = await memberEmails(members.docs.map((d) => d.id));
  const prefs = { summaryEmail: household.get('summaryEmail'), cycleReminder: household.get('cycleReminder') };
  return (kind: EmailKind) => members.docs
    .filter((m) => wantsEmail(kind, m.get('emails'), prefs))
    .map((m) => addresses.get(m.id))
    .filter((e): e is string => Boolean(e));
}

async function loadHousehold(db: Firestore, householdId: string) {
  const ref = db.doc(`households/${householdId}`);
  const [household, statementSnap] = await Promise.all([
    ref.get(),
    ref.collection('statements').get(),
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
  const who = await audience(ref, household);
  const emails = who('summary');
  const custom = household.get('customCategories');
  return {
    ref,
    enabled: emails.length > 0,
    lastSent: str(household.get('summaryLastSent')),
    basis: (household.get('monthBasis') === 'paid' ? 'paid' : 'spent') as MonthBasis,
    customCategories: Array.isArray(custom)
      ? custom.filter((c) => c && typeof c.name === 'string').map((c) => ({ name: c.name as string, parent: str(c.parent) ?? null }))
      : [],
    statements,
    emails,
    reviewEmails: who('yearReview'),
    reviewSent: str(household.get('yearReviewSent')),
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

async function send(login: MailLogin, to: string[], mail: Mail) {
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

/* ── Previews: every email, as it looks, for Settings › Emails ── */

export const PREVIEW_KINDS: EmailKind[] = [
  'summary', 'weekly', 'yearReview', 'budget', 'subscriptions', 'reimbursements', 'largePurchase', 'statementEnded', 'alertsStopped',
];

/** Made-up numbers for the emails that wait for something to happen; never the household's own */
export function exampleMail(kind: EmailKind, today: string, largeOver: number): Mail | null {
  const day = (n: number) => addDays(today, n);
  switch (kind) {
    case 'weekly':
      return renderWeekly({
        from: day(-7), to: day(-1), spent: 612.4, purchases: 14,
        top: [{ name: 'Groceries', total: 248.1 }, { name: 'Dining', total: 131.75 }, { name: 'Gas', total: 92.3 }],
        pace: { spent: 1840, usualByNow: 1710, daysLeft: 12, projected: 2950 }, toReview: 3,
      }, APP_URL);
    case 'budget':
      return renderBudget([{ category: 'Dining', spent: 330, limit: 400, level: 80 }], 9, APP_URL, [{ category: 'Dining', spent: 330, projected: 470, limit: 400 }]);
    case 'subscriptions':
      return renderSubscriptions([
        { name: 'Streaming service', kind: 'up', amount: 20.99, previous: 18.99 },
        { name: 'Gym membership', kind: 'new', amount: 54.99 },
        { name: 'Music app', kind: 'stopped', amount: 11.99 },
      ], APP_URL);
    case 'reimbursements':
      return renderReimbursements([
        { description: 'Concert tickets', amount: 186.5, transDate: day(-21) },
        { description: 'Group dinner', amount: 92.4, transDate: day(-16) },
      ], APP_URL);
    case 'largePurchase':
      return renderLargePurchase({ store: 'Furniture store', amount: Math.max(largeOver, 1) + 149.99, date: today, category: 'Shopping' }, APP_URL);
    case 'statementEnded':
      return renderReminder({ periodStart: day(-30), periodEnd: day(-1), purchases: 42, toReview: 5, cardName: 'Your card' }, APP_URL);
    case 'alertsStopped':
      return renderAlertsQuiet(Date.parse(`${day(-6)}T15:00:00Z`), today, APP_URL);
    default:
      return null;
  }
}

/**
 * One email, as it would look. The summaries use the household's own statements; the rest wait for
 * something to happen, so they show made-up numbers. Null when there's nothing to show yet.
 */
export async function previewEmail(db: Firestore, householdId: string, kind: EmailKind, now = new Date()): Promise<{ subject: string; html: string; text: string; example: boolean } | null> {
  if (kind === 'summary' || kind === 'yearReview') {
    const h = await loadHousehold(db, householdId);
    const month = monthToSend(h.statements, h.basis, undefined, Number.MAX_SAFE_INTEGER);
    if (!month) return null;
    const mail = kind === 'summary' ? await composeFor(db, h, month) : renderYearReview(await composeYear(db, h, month.slice(0, 4)), APP_URL);
    return { ...mail, example: false };
  }
  const household = await db.doc(`households/${householdId}`).get();
  const mail = exampleMail(kind, torontoDay(now), largePurchaseThreshold(household.get('largePurchaseAmount')));
  return mail && { ...mail, example: true };
}

/** "Send me a test": one email to the person who asked only */
export async function sendTestEmail(db: Firestore, login: MailLogin, householdId: string, kind: EmailKind, email: string): Promise<boolean> {
  const mail = await previewEmail(db, householdId, kind);
  if (!mail) return false;
  await send(login, [email], { ...mail, subject: `[Test] ${mail.subject}` });
  return true;
}

/** A year's review: its statements and the year before's (for changes), with income and fixed bills if set */
async function composeYear(db: Firestore, h: Household, year: string) {
  const prev = String(+year - 1);
  const monthOf = new Map(h.statements.map((s) => [s.id, statementMonth(s, h.basis)]));
  const ids = h.statements.filter((s) => { const m = monthOf.get(s.id) ?? ''; return m.startsWith(`${year}-`) || m.startsWith(`${prev}-`); }).map((s) => s.id);
  const [txns, income, fixed] = await Promise.all([
    loadTransactions(db, h, ids),
    h.ref.collection('incomeSources').get(),
    h.ref.collection('fixedExpenses').get(),
  ]);
  const groupOf = groupLookup(h.customCategories);
  const lines = txns
    .map((t) => ({ month: monthOf.get(t.statementId) ?? '', group: groupOf(t.category), description: t.description, amount: reviewAmount(t) }))
    .filter((l) => l.month && l.amount !== 0);
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const earlier = (v: unknown) => (Array.isArray(v) ? v.filter((e) => e && typeof e.until === 'string' && typeof e.amount === 'number') : undefined);
  const sources = income.docs.map((d) => ({ amount: num(d.get('amount')), earlier: earlier(d.get('earlier')), since: str(d.get('since'))?.match(/^\d{4}-\d{2}-\d{2}$/)?.[0], paystubs: readPaystubs(d.get('paystubs')), changes: readChanges(d.get('changes')) }));
  const bills = fixed.docs
    .filter((d) => typeof d.get('startDate') === 'string')
    .map((d) => ({ amount: num(d.get('amount')), startDate: d.get('startDate') as string, endDate: str(d.get('endDate')), earlier: earlier(d.get('earlier')) }));
  return buildYearReview({
    year,
    lines,
    incomeIn: sources.length ? (m) => sources.reduce((s, src) => s + incomeInMonth(src, m), 0) : undefined,
    fixedIn: (m) => fixedInMonth(bills, m),
  });
}

/**
 * The daily check for the year in review: once December's statements settle, one email to whoever
 * wants it. Returns what was sent, for the logs.
 */
export async function sendYearReviews(db: Firestore, login: MailLogin, now = Date.now()): Promise<string[]> {
  const sent: string[] = [];
  for (const householdId of await approvedHouseholds(db)) {
    try {
      const h = await loadHousehold(db, householdId);
      const year = yearToReview(monthToSend(h.statements, h.basis, undefined, now), h.reviewSent);
      if (!year || h.reviewEmails.length === 0) continue;
      const review = await composeYear(db, h, year);
      if (review.months < REVIEW_MIN_MONTHS) continue;
      // Mark it first: a retry after a half-finished run should skip, not send twice
      await h.ref.update({ yearReviewSent: year });
      await send(login, h.reviewEmails, renderYearReview(review, APP_URL));
      sent.push(`${householdId} ${year}`);
    } catch (err) {
      console.error('Year in review failed for', householdId, err);
    }
  }
  return sent;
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
      const live = await ref.collection('statements').where('status', '==', 'in-progress').get();
      const due = live.docs.filter((d) => {
        const periodStart = str(d.get('periodStart'));
        const periodEnd = str(d.get('periodEnd'));
        return periodStart && periodEnd && reminderDue({ periodStart, periodEnd, remindedAt: d.get('remindedAt') }, today);
      });
      if (due.length === 0) continue;
      const emails = (await audience(ref, household))('statementEnded');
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

/* ── Notices: large purchases, budgets, the week, monthly charges, money owed back, quiet alerts ── */

const millis = (v: unknown) => (v && typeof (v as { toMillis?: unknown }).toMillis === 'function' ? (v as { toMillis: () => number }).toMillis() : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

function spendOf(d: FirebaseFirestore.DocumentSnapshot): Spend & { transDate: string; description: string; statementId: string; confirmed: boolean } {
  return {
    category: str(d.get('category')) ?? 'Other',
    amount: num(d.get('amount')) ?? 0,
    isCredit: d.get('isCredit') === true,
    reimbursed: d.get('reimbursed') === true,
    partialPayAmount: num(d.get('partialPayAmount')) ?? null,
    transDate: str(d.get('transDate')) ?? '',
    description: str(d.get('description')) ?? '',
    statementId: str(d.get('statementId')) ?? '',
    confirmed: d.get('confirmed') === true,
  };
}
const paidOf = (t: Spend) => (t.isCredit || t.reimbursed ? 0 : t.partialPayAmount != null && t.partialPayAmount > 0 ? t.partialPayAmount : t.amount);

async function txnsOf(ref: FirebaseFirestore.DocumentReference, statementIds: string[]) {
  const out: ReturnType<typeof spendOf>[] = [];
  for (let i = 0; i < statementIds.length; i += 30) {
    const snap = await ref.collection('transactions').where('statementId', 'in', statementIds.slice(i, i + 30)).get();
    out.push(...snap.docs.map(spendOf).filter((t) => t.category !== 'Payment'));
  }
  return out;
}

/** Right after an alert adds a big purchase: an email to whoever wants one */
export async function sendLargePurchase(db: Firestore, login: MailLogin, householdId: string, transactionId: string): Promise<boolean> {
  const ref = db.doc(`households/${householdId}`);
  const [household, txn] = await Promise.all([ref.get(), ref.collection('transactions').doc(transactionId).get()]);
  if (!txn.exists) return false;
  const t = spendOf(txn);
  if (t.isCredit || t.amount < largePurchaseThreshold(household.get('largePurchaseAmount'))) return false;
  const to = (await audience(ref, household))('largePurchase');
  if (to.length === 0) return false;
  await send(login, to, renderLargePurchase({ store: t.description, amount: t.amount, date: t.transDate, cardholder: str(txn.get('cardholder')), category: t.category }, APP_URL));
  return true;
}

/** How far into the current statement period today is (by the one that ends first, when there are several cards) */
function periodDays(current: FirebaseFirestore.QueryDocumentSnapshot[], today: string): { daysIn: number; days: number } {
  const s = [...current].sort((a, b) => String(a.get('periodEnd')).localeCompare(String(b.get('periodEnd'))))[0];
  const at = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
  const start = String(s.get('periodStart'));
  const end = String(s.get('periodEnd'));
  return { daysIn: Math.round((at(today) - at(start)) / 86_400_000) + 1, days: Math.round((at(end) - at(start)) / 86_400_000) + 1 };
}

/** Every morning: whichever notices are due for each household. Returns what was sent, for the logs. */
export async function sendDailyNotices(db: Firestore, login: MailLogin, now = new Date()): Promise<string[]> {
  const sent: string[] = [];
  const today = torontoDay(now);
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  for (const householdId of await approvedHouseholds(db)) {
    const ref = db.doc(`households/${householdId}`);
    try {
      const household = await ref.get();
      const to = await audience(ref, household);
      const statements = (await ref.collection('statements').get()).docs;
      const note = async (kind: EmailKind, mark: Record<string, unknown>, mail: () => Promise<Mail | null>) => {
        const list = to(kind);
        if (list.length === 0) return;
        const m = await mail();
        if (!m) return;
        // Mark it first: a retry after a half-finished run should skip, not send twice
        await ref.set(mark, { merge: true });
        await send(login, list, m);
        sent.push(`${householdId} ${kind}`);
      };
      const isLive = (s: FirebaseFirestore.QueryDocumentSnapshot) => s.get('status') === 'in-progress';
      const current = statements.filter((s) => isLive(s) && str(s.get('periodStart'))! <= today && today <= str(s.get('periodEnd'))!);

      // Alerts stopped coming in
      const alerts = household.get('alerts') ?? {};
      const quiet = alertsQuiet({
        connectedAt: millis(alerts.connectedAt), lastReceivedAt: millis(alerts.lastReceivedAt), off: alerts.off === true, quietWarnedFor: num(alerts.quietWarnedFor),
      }, now.getTime());
      if (quiet !== null) await note('alertsStopped', { alerts: { quietWarnedFor: quiet } }, async () => renderAlertsQuiet(quiet, today, APP_URL));

      // Budgets crossing 80% or 100% this statement period
      if (current.length) {
        await note('budget', {}, async () => {
          const goals = (await ref.collection('budgetGoals').get()).docs
            .map((d) => ({ category: str(d.get('category')) ?? '', monthlyAmount: num(d.get('monthlyAmount')) ?? 0 }));
          if (goals.length === 0) return null;
          const custom = household.get('customCategories');
          const group = groupLookup(Array.isArray(custom) ? custom.filter((c) => c && typeof c.name === 'string').map((c) => ({ name: c.name, parent: str(c.parent) ?? null })) : []);
          const key = current.map((s) => s.id).sort().join(',');
          const prev = household.get('budgetWarned');
          const warned: Record<string, number> = prev && prev.key === key ? prev.levels ?? {} : {};
          const levels = budgetLevels(goals, await txnsOf(ref, current.map((s) => s.id)), group);
          const news = budgetNews(levels, warned);
          if (news.length === 0) return null;
          await ref.set({ budgetWarned: { key, levels: { ...warned, ...Object.fromEntries(news.map((l) => [l.category, l.level])) } } }, { merge: true });
          const end = current.map((s) => str(s.get('periodEnd'))!).sort()[0];
          const daysLeft = Math.max(0, Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000));
          const { daysIn, days } = periodDays(current, today);
          return renderBudget(news, daysLeft, APP_URL, budgetForecasts(levels, daysIn, days));
        });
      }

      // Sundays: the week that was
      if (weekday === 0 && household.get('weeklySentOn') !== today) {
        await note('weekly', { weeklySentOn: today }, async () => {
          const from = addDays(today, -7);
          const to7 = addDays(today, -1);
          const week = (await ref.collection('transactions').where('transDate', '>=', from).get()).docs
            .map(spendOf).filter((t) => t.transDate <= to7 && t.category !== 'Payment' && !t.isCredit);
          const custom = household.get('customCategories');
          const group = groupLookup(Array.isArray(custom) ? custom.filter((c) => c && typeof c.name === 'string').map((c) => ({ name: c.name, parent: str(c.parent) ?? null })) : []);
          const byGroup = new Map<string, number>();
          for (const t of week) byGroup.set(group(t.category), (byGroup.get(group(t.category)) ?? 0) + paidOf(t));
          const top = [...byGroup].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, total]) => ({ name, total }));
          let pace = null;
          let forecasts: ReturnType<typeof budgetForecasts> = [];
          let toReview = 0;
          if (current.length) {
            const liveTxns = await txnsOf(ref, current.map((s) => s.id));
            toReview = liveTxns.filter((t) => !t.confirmed && !t.isCredit).length;
            let spent = 0;
            let usualByNow = 0;
            let daysLeft = 0;
            for (const s of current) {
              const start = str(s.get('periodStart'))!;
              const end = str(s.get('periodEnd'))!;
              const days = Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 86_400_000) + 1;
              const daysIn = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 86_400_000) + 1;
              daysLeft = Math.max(daysLeft, days - daysIn);
              spent += liveTxns.filter((t) => t.statementId === s.id).reduce((a, t) => a + paidOf(t), 0);
              const past = statements
                .filter((p) => !isLive(p) && p.get('cardProfileId') === s.get('cardProfileId'))
                .sort((a, b) => String(b.get('periodEnd')).localeCompare(String(a.get('periodEnd'))))
                .slice(0, 6);
              if (past.length) {
                const pastTxns = await txnsOf(ref, past.map((p) => p.id));
                usualByNow += (pastTxns.reduce((a, t) => a + paidOf(t), 0) / past.length) * (daysIn / days);
              }
            }
            const { daysIn, days } = periodDays(current, today);
            if (usualByNow > 0) pace = { spent, usualByNow, daysLeft, projected: projectTotal(spent, daysIn, days) };
            const goals = (await ref.collection('budgetGoals').get()).docs
              .map((d) => ({ category: str(d.get('category')) ?? '', monthlyAmount: num(d.get('monthlyAmount')) ?? 0 }));
            if (goals.length) forecasts = budgetForecasts(budgetLevels(goals, liveTxns, group), daysIn, days);
          }
          if (week.length === 0 && !pace) return null;
          return renderWeekly({ from, to: to7, spent: week.reduce((a, t) => a + paidOf(t), 0), purchases: week.length, top, pace, forecasts, toReview }, APP_URL);
        });
      }

      // A statement that came in this week: what changed in the monthly charges
      const fresh = statements.filter((s) => !isLive(s) && !s.get('subscriptionsCheckedAt')
        && (millis(s.get('uploadedAt')) ?? 0) > now.getTime() - 7 * 86_400_000);
      for (const s of fresh) {
        await s.ref.update({ subscriptionsCheckedAt: FieldValue.serverTimestamp() });
        await note('subscriptions', {}, async () => {
          const card = statements
            .filter((p) => !isLive(p) && p.get('cardProfileId') === s.get('cardProfileId') && String(p.get('periodEnd')) <= String(s.get('periodEnd')))
            .sort((a, b) => String(a.get('periodEnd')).localeCompare(String(b.get('periodEnd'))))
            .slice(-6);
          const txns = await txnsOf(ref, card.map((p) => p.id));
          const changes = subscriptionChanges(card.map((p) => txns.filter((t) => t.statementId === p.id)));
          return changes.length ? renderSubscriptions(changes, APP_URL) : null;
        });
      }

      // Mondays: money still expected back
      if (weekday === 1 && household.get('reimbursementsSentOn') !== today) {
        await note('reimbursements', { reimbursementsSentOn: today }, async () => {
          const pending = (await ref.collection('transactions').where('reimbursePending', '==', true).get()).docs
            .map((d) => ({ ...spendOf(d), pendingSince: str(d.get('pendingSince')) }))
            .filter((t) => !t.reimbursed);
          const owed = overdueReimbursements(pending, today);
          return owed.length ? renderReimbursements(owed, APP_URL) : null;
        });
      }
    } catch (err) {
      console.error('Daily notices failed for', householdId, err);
    }
  }
  return sent;
}
