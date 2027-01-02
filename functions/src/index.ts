import { setGlobalOptions } from 'firebase-functions/v2';
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineSecret } from 'firebase-functions/params';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { BUILT_IN_CATEGORIES } from './categories';
import { mayCreateHousehold, requireApprovedMember, useClaude } from './access';
import { PREVIEW_KINDS, previewEmail, previewSummary, sendCycleReminders, sendDailyNotices, sendDueSummaries, sendLargePurchase, sendTestEmail, sendTestSummary, sendYearReviews } from './mail';
import type { EmailKind } from './notices';
import { createAlertKey, disconnectAlerts, householdForKey, ingestAlertEmail, readAlertEmail, type ReadAlert } from './alertIngest';
import { bearerKey } from './alerts';
import { ReadStatementInput, statementRequest, tidyStatement } from './statementReader';
import { PAYSTUB_PROMPT, ReadPaystubInput, paystubSchema, tidyPaystub } from './paystubReader';
import { redactStatementText } from './redact';

/** Every function runs in Toronto, next to the database (northamerica-northeast2), so statements, paystubs
 * and alerts are handled in Canada. Must match FUNCTIONS_REGION in src/firebase.ts; the Gmail alert script's
 * address has the region in it too. */
setGlobalOptions({ region: 'northamerica-northeast2' });

/**
 * Start the default Admin app if it isn't yet. Check for it by name: firebase-functions starts its own
 * app for checking sign-ins, so "any app exists" doesn't mean ours does.
 */
function startAdmin(): void {
  if (!getApps().some((a) => a.name === '[DEFAULT]')) initializeApp();
}

/** Signed in, and a member of a household approved in config/access */
async function requireMember(uid: string | undefined, opts: { setUp?: boolean } = {}): Promise<string> {
  // Started on first call, not at load: the deploy tool loads this file to read the function list
  startAdmin();
  return requireApprovedMember(getFirestore(), uid, opts);
}

const anthropicKey = defineSecret('ANTHROPIC_API_KEY');

const MODEL = 'claude-haiku-5-5';

/** Check what the app sent; anything malformed is the caller's mistake, not ours. */
function readInput<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new HttpsError('invalid-argument', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  }
  return parsed.data;
}

/**
 * Ask Claude for JSON matching `schema`. The reply is checked against the schema by the SDK, so the
 * result is either the right shape or an error the app can show; never half-parsed JSON.
 */
async function askForJson<T extends z.ZodType>(
  content: Anthropic.MessageParam['content'],
  schema: T,
): Promise<z.infer<T>> {
  const client = new Anthropic({ apiKey: anthropicKey.value() });
  let response;
  try {
    response = await client.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      // Reading a statement or screenshot is routine work: think a little, answer quickly
      output_config: { effort: 'low', format: zodOutputFormat(schema) },
      messages: [{ role: 'user', content }],
    });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) {
      throw new HttpsError('resource-exhausted', 'Claude is busy right now. Try again in a minute.');
    }
    if (err instanceof Anthropic.APIError) {
      console.error('Claude API error', err.status, err.message);
      throw new HttpsError('unavailable', 'Could not reach Claude. Try again.');
    }
    // parse() throws when the reply is cut off or doesn't match the schema
    // Only the kind of error: the message can hold what Claude read (paystub or statement amounts)
    console.error('Claude reply did not match the schema', err instanceof Error ? err.name : typeof err);
    throw new HttpsError('internal', 'Claude’s answer could not be read. Try again.');
  }

  switch (response.stop_reason) {
    case 'end_turn':
      break;
    case 'max_tokens':
      throw new HttpsError('resource-exhausted', 'Too much to read at once. Try a smaller file or screenshot.');
    case 'refusal':
      throw new HttpsError('failed-precondition', 'Claude declined to read this file.');
    default:
      // e.g. schema_enforcement_failed: the output never matched the schema, so there is nothing to use
      console.error('Unexpected stop reason', response.stop_reason);
      throw new HttpsError('internal', 'Claude’s answer could not be read. Try again.');
  }
  if (response.parsed_output == null) throw new HttpsError('internal', 'Claude returned an empty answer. Try again.');
  return response.parsed_output;
}

/* ── generateMappings: learn a new card's statement layout and categorize its merchants ── */

const MappingsInput = z.object({
  descriptions: z.array(z.string().max(300)).min(1, 'descriptions must be a non-empty array'),
  pdfText: z.string().optional(),
  /** Names exactly as they appear on a joint card's statement */
  jointCardholders: z.array(z.string().max(100)).max(10).optional(),
  /** The household's own categories (Settings › Categories), offered alongside the built-in ones */
  customCategories: z.array(z.string()).optional(),
});

export const generateMappings = onCall(
  { secrets: [anthropicKey], cors: true, maxInstances: 2 },
  async (request) => {
    const householdId = await requireMember(request.auth?.uid);
    await useClaude(getFirestore(), householdId, 'read');
    const { descriptions, pdfText, jointCardholders, customCategories } = readInput(MappingsInput, request.data);

    const builtIn: readonly string[] = BUILT_IN_CATEGORIES;
    const extra = (customCategories ?? [])
      .map((c) => c.trim())
      .filter((c) => c && c.length <= 30 && !builtIn.includes(c))
      .slice(0, 30);
    const categories: string[] = [...builtIn.filter((c) => c !== 'Other'), ...extra, 'Other'];

    const capped = descriptions.slice(0, 200);
    // The first ~8000 characters show the statement's layout and keep the request small
    const textSample = pdfText ? redactStatementText(pdfText).slice(0, 8000) : '';
    const joint = jointCardholders && jointCardholders.length > 0
      ? `\n\nIMPORTANT: The user has confirmed this is a joint card with these cardholders (exact names from the statement): ${jointCardholders.join(', ')}. Use these as the cardholderPatterns and set hasSections to true.`
      : '';

    const schema = z.object({
      profile: z.object({
        bankName: z.string(),
        cardholders: z.array(z.string()),
        cardholderPatterns: z.array(z.string()),
        hasSections: z.boolean(),
        useTwoDateFormat: z.boolean(),
        creditIndicator: z.string(),
        totalsLabels: z.object({ purchases: z.string(), credits: z.string() }),
      }),
      mappings: z.array(z.object({
        merchantPattern: z.string(),
        category: z.enum(categories as [string, ...string[]]),
      })),
    });

    const result = await askForJson(
      `You are analyzing a credit card statement. Do TWO things:

1. ANALYZE THE STATEMENT FORMAT from this PDF text sample:${joint}
"""
${textSample}
"""

Determine:
- bankName: the bank or card issuer (e.g. "BMO", "TD", "RBC", "CIBC", "Scotiabank", "Amex"), or "Unknown"
- cardholders: cardholder DISPLAY names found (e.g. ["Alex Morgan", "Sam Lee"]), in title case
- cardholderPatterns: the EXACT text used in the PDF to identify each cardholder section (e.g. ["MR ALEX MORGAN", "MS SAM LEE"]), in the same order as cardholders. These must match the PDF text exactly.
- hasSections: true if the statement groups transactions under separate cardholder headings, false if all transactions are listed together
- useTwoDateFormat: true if each transaction line has TWO dates (transaction date + posting date), false if only one date
- creditIndicator: what marks a credit/refund, usually "CR", "-", or "negative". Use the exact text from the statement.
- totalsLabels: the EXACT label the statement's account summary prints before (a) the total of new purchases and (b) the total of payments and credits, e.g. {"purchases": "Purchases and other charges", "credits": "Payments and credits"}. Use "" for one it doesn't print.

2. CATEGORIZE EACH MERCHANT below into exactly one category.

Merchant descriptions:
${capped.map((d, i) => `${i + 1}. "${d}"`).join('\n')}

For each merchant:
- merchantPattern: a lowercase 2-3 word identifier. Remove store numbers (#123), province/state codes (ON, BC, AB, etc.), trailing digits, and special characters like *.
- category: the best fit from the allowed categories.`,
      schema,
    );

    result.mappings = result.mappings.filter((m) => m.merchantPattern.trim());
    return result;
  },
);

/* ── readStatement: read every line of a statement with Claude, when the app's own reading doesn't add up ── */

export const readStatement = onCall(
  { secrets: [anthropicKey], cors: true, maxInstances: 2, timeoutSeconds: 180 },
  async (request) => {
    const householdId = await requireMember(request.auth?.uid);
    await useClaude(getFirestore(), householdId, 'read');
    const input = readInput(ReadStatementInput, request.data);
    // No full card numbers, address or email reach Claude, even from an older copy of the app
    const { prompt, schema } = statementRequest({ ...input, pdfText: redactStatementText(input.pdfText) });
    return tidyStatement(await askForJson(prompt, schema));
  },
);

/* ── readPaystub: read a paystub (PDF or picture), for working out take-home pay ── */

export const readPaystub = onCall(
  { secrets: [anthropicKey], cors: true, maxInstances: 2, timeoutSeconds: 120 },
  async (request) => {
    const householdId = await requireMember(request.auth?.uid, { setUp: true });
    await useClaude(getFirestore(), householdId, 'read');
    const { fileBase64, mediaType } = readInput(ReadPaystubInput, request.data);
    // Read and answered; the file itself isn't kept anywhere
    const file: Anthropic.ContentBlockParam = mediaType === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: fileBase64 } }
      : { type: 'image', source: { type: 'base64', media_type: mediaType, data: fileBase64 } };
    const result = await askForJson([file, { type: 'text', text: PAYSTUB_PROMPT }], paystubSchema);
    if (!result.isPaystub) throw new HttpsError('failed-precondition', 'That doesn’t look like a paystub.');
    return tidyPaystub(result);
  },
);

/* ── extractScreenshot: read transactions from a banking app screenshot ── */

const ScreenshotInput = z.object({
  // About 7 MB of image at most
  imageBase64: z.string().min(1, 'imageBase64 is required').max(10_000_000, 'Image is too large'),
  mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp'], { message: 'Unsupported image type' }),
  existingTransactions: z.array(z.object({
    date: z.string().max(20),
    description: z.string().max(300),
    amount: z.number(),
  })).optional(),
});

const isoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

export const extractScreenshot = onCall(
  { secrets: [anthropicKey], cors: true, maxInstances: 2 },
  async (request) => {
    const householdId = await requireMember(request.auth?.uid);
    await useClaude(getFirestore(), householdId, 'read');
    const { imageBase64, mediaType, existingTransactions } = readInput(ScreenshotInput, request.data);

    let dedupeInstructions = '';
    if (existingTransactions && existingTransactions.length > 0) {
      dedupeInstructions = `\n\nIMPORTANT: The user already has these transactions recorded. Do NOT include any transaction that matches one below (same date, similar description, same amount). List any you leave out in "skipped" with the reason.
Existing transactions:
${existingTransactions.slice(0, 500).map((t) => `- ${t.date} | ${t.description} | $${t.amount}`).join('\n')}`;
    }

    const schema = z.object({
      statementMonth: z.string(),
      periodStart: z.string(),
      periodEnd: z.string(),
      transactions: z.array(z.object({
        date: z.string(),
        description: z.string(),
        amount: z.number(),
        isPending: z.boolean(),
        isCredit: z.boolean(),
      })),
      skipped: z.array(z.object({
        date: z.string(),
        description: z.string(),
        amount: z.number(),
        reason: z.string(),
      })),
    });

    const result = await askForJson(
      [
        { type: 'image', source: { type: 'base64', media_type: mediaType, data: imageBase64 } },
        {
          type: 'text',
          text: `Extract all transactions from this bank/credit card statement screenshot.

For each transaction:
- date: the transaction date as YYYY-MM-DD. Use the year shown in the screenshot; if no year is visible, use ${new Date().getFullYear()}.
- description: the merchant/description text exactly as shown
- amount: the dollar amount as a positive number (no $ sign)
- isPending: true if it is listed under "PENDING" or similar, false if posted/completed
- isCredit: true for a credit, refund or payment, false for a charge

Also:
- statementMonth: the billing month these transactions belong to, as YYYY-MM
- periodStart: the earliest transaction date, as YYYY-MM-DD
- periodEnd: the latest transaction date, as YYYY-MM-DD
- skipped: transactions you left out and why (empty if none)${dedupeInstructions}`,
        },
      ],
      schema,
    );

    result.transactions = result.transactions.filter((t) => isoDate(t.date) && t.description.trim() && Number.isFinite(t.amount));
    return result;
  },
);

/* ── Monthly summary email ── */

// A Gmail address and an app password for it (Google Account › Security › App passwords)
const mailUser = defineSecret('MAIL_USER');
const mailAppPassword = defineSecret('MAIL_APP_PASSWORD');

/** Every morning: the monthly summary (once a month, after statements settle), cycle-end reminders, the year in review and the other notices. */
export const monthlySummaries = onSchedule(
  { schedule: 'every day 09:00', timeZone: 'America/Toronto', secrets: [mailUser, mailAppPassword], maxInstances: 1 },
  async () => {
    startAdmin();
    const sent = await sendDueSummaries(getFirestore(), { user: mailUser.value(), appPassword: mailAppPassword.value() });
    console.log(sent.length ? `Sent monthly summaries: ${sent.join(', ')}` : 'No monthly summaries due');
    const reminded = await sendCycleReminders(getFirestore(), { user: mailUser.value(), appPassword: mailAppPassword.value() });
    if (reminded.length) console.log(`Sent cycle reminders: ${reminded.join(', ')}`);
    const reviews = await sendYearReviews(getFirestore(), { user: mailUser.value(), appPassword: mailAppPassword.value() });
    if (reviews.length) console.log(`Sent year in review: ${reviews.join(', ')}`);
    const notices = await sendDailyNotices(getFirestore(), { user: mailUser.value(), appPassword: mailAppPassword.value() });
    if (notices.length) console.log(`Sent notices: ${notices.join(', ')}`);
  },
);

/**
 * What the signed-in person's account may do, so the app shows only what will work: create a household
 * (the welcome screen), and use Claude in their household (reading statements, paystubs and screenshots,
 * email previews, purchase alerts). Answers for the caller only; the lists themselves stay private.
 */
export const householdAccess = onCall(
  { cors: true, maxInstances: 2 },
  async (request) => {
    if (!request.auth) throw new HttpsError('unauthenticated', 'Must be signed in');
    startAdmin();
    const db = getFirestore();
    const token = request.auth.token;
    const [canCreate, claude] = await Promise.all([
      mayCreateHousehold(db, token.email, token.email_verified === true),
      requireApprovedMember(db, request.auth.uid).then(() => true, () => false),
    ]);
    return { canCreate, claude };
  },
);

/** Settings › Monthly summary email › Preview: the newest month's email, shown in the app, not sent. */
export const summaryPreview = onCall(
  { cors: true, maxInstances: 2 },
  async (request) => {
    const householdId = await requireMember(request.auth?.uid);
    let preview;
    try {
      preview = await previewSummary(getFirestore(), householdId);
    } catch (err) {
      console.error('Summary preview failed', err);
      throw new HttpsError('unavailable', 'The preview could not be made. Try again later.');
    }
    if (!preview) throw new HttpsError('failed-precondition', 'Upload a statement first');
    return preview;
  },
);

/** Settings › "Send me a test summary": the newest month's summary, to the signed-in person only. */
export const sendSummaryTest = onCall(
  { secrets: [mailUser, mailAppPassword], cors: true, maxInstances: 1 },
  async (request) => {
    const householdId = await requireMember(request.auth?.uid);
    const email = request.auth?.token.email;
    if (!email || request.auth?.token.email_verified !== true) {
      throw new HttpsError('failed-precondition', 'Your account has no verified email address');
    }
    let month: string | null;
    try {
      month = await sendTestSummary(getFirestore(), { user: mailUser.value(), appPassword: mailAppPassword.value() }, householdId, email);
    } catch (err) {
      console.error('Test summary failed', err);
      throw new HttpsError('unavailable', 'The email could not be sent. Try again later.');
    }
    if (!month) throw new HttpsError('failed-precondition', 'Upload a statement first');
    return { month, email };
  },
);

/** Settings › Emails › Preview: any email, shown in the app, not sent */
export const emailPreview = onCall(
  { cors: true, maxInstances: 2 },
  async (request) => {
    const householdId = await requireMember(request.auth?.uid);
    const kind = previewKind(request.data);
    let preview;
    try {
      preview = await previewEmail(getFirestore(), householdId, kind);
    } catch (err) {
      console.error('Email preview failed', kind, err);
      throw new HttpsError('unavailable', 'The preview could not be made. Try again later.');
    }
    if (!preview) throw new HttpsError('failed-precondition', 'Upload a statement first');
    return { subject: preview.subject, html: preview.html, example: preview.example };
  },
);

/** Settings › Emails › Preview › "Send me a test": that email, to the signed-in person only */
export const sendEmailTest = onCall(
  { secrets: [mailUser, mailAppPassword], cors: true, maxInstances: 1 },
  async (request) => {
    const householdId = await requireMember(request.auth?.uid);
    const kind = previewKind(request.data);
    const email = request.auth?.token.email;
    if (!email || request.auth?.token.email_verified !== true) {
      throw new HttpsError('failed-precondition', 'Your account has no verified email address');
    }
    let sent: boolean;
    try {
      sent = await sendTestEmail(getFirestore(), { user: mailUser.value(), appPassword: mailAppPassword.value() }, householdId, kind, email);
    } catch (err) {
      console.error('Test email failed', kind, err);
      throw new HttpsError('unavailable', 'The email could not be sent. Try again later.');
    }
    if (!sent) throw new HttpsError('failed-precondition', 'Upload a statement first');
    return { email };
  },
);

function previewKind(data: unknown): EmailKind {
  const kind = data && typeof data === 'object' ? (data as { kind?: unknown }).kind : undefined;
  if (typeof kind !== 'string' || !(PREVIEW_KINDS as string[]).includes(kind)) throw new HttpsError('invalid-argument', 'Unknown email');
  return kind as EmailKind;
}

/* ── Purchases from BMO alert emails ── */

/** Settings › Automatic purchases › Set up: a new key for the Gmail script (replaces any old one). */
export const createAlertConnection = onCall(
  { cors: true, maxInstances: 1 },
  async (request) => {
    const householdId = await requireMember(request.auth?.uid, { setUp: true });
    return { key: await createAlertKey(getFirestore(), householdId, request.auth!.uid) };
  },
);

/** Settings › Automatic purchases › Disconnect: the script's key stops working. */
export const removeAlertConnection = onCall(
  { cors: true, maxInstances: 1 },
  async (request) => {
    const householdId = await requireMember(request.auth?.uid, { setUp: true });
    await disconnectAlerts(getFirestore(), householdId);
    return { ok: true };
  },
);

/** Read one alert email with Claude: is it a purchase, for how much, where, on which card. */
async function readAlertWithClaude(text: string, categories: string[]): Promise<ReadAlert> {
  const schema = z.object({
    kind: z.enum(['purchase', 'refund', 'other']),
    amount: z.number(),
    merchant: z.string(),
    date: z.string(),
    cardEnding: z.string(),
    category: z.string(),
  });
  return askForJson(
    `This is an email from BMO Bank of Montreal. Decide whether it reports a single card purchase (an authorized transaction).
- kind: "purchase" for a purchase or authorization, "refund" for a refund or credit, "other" for anything else (payments, statements, offers, security notices).
- amount: the purchase amount in dollars, a positive number (0 if not a purchase).
- merchant: the merchant exactly as written in the email, or "" if it isn't named.
- date: the purchase date as YYYY-MM-DD if the email states it, else "".
- cardEnding: the last four digits of the card if shown, else "".
- category: the best fit for this merchant from: ${categories.join(', ')}. Use "Other" if unsure.

${text}`,
    schema,
  );
}

/** The Gmail script posts each BMO email here, with the household's key. */
export const ingestAlert = onRequest(
  { secrets: [anthropicKey, mailUser, mailAppPassword], maxInstances: 2, timeoutSeconds: 60 },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
    const key = bearerKey(req.get('authorization'));
    startAdmin();
    const db = getFirestore();
    const householdId = key ? await householdForKey(db, key) : null;
    if (!householdId) { res.status(401).json({ error: 'Unknown key. Set it up again in Settings.' }); return; }
    try {
      const email = readAlertEmail(req.body);
      // Each alert Claude reads counts toward the household's daily limit
      const result = await ingestAlertEmail(db, householdId, email, async (text, categories) => {
        await useClaude(db, householdId, 'alert');
        return readAlertWithClaude(text, categories);
      });
      // A big purchase: tell whoever wants to know. The purchase is saved either way.
      if (result.status === 'added' && result.transactionId) {
        await sendLargePurchase(db, { user: mailUser.value(), appPassword: mailAppPassword.value() }, householdId, result.transactionId)
          .catch((err) => console.error('Large purchase email failed', err));
      }
      res.status(200).json(result);
    } catch (err) {
      if (err instanceof HttpsError && err.code === 'invalid-argument') { res.status(400).json({ error: err.message }); return; }
      // Over today's limit: 429, so the script keeps the email and tries again (it looks back 2 days)
      if (err instanceof HttpsError && err.code === 'resource-exhausted') { res.status(429).json({ error: err.message }); return; }
      console.error('Alert ingest failed', err);
      // 5xx: the script keeps the email and tries again next time
      res.status(503).json({ error: 'Try again later' });
    }
  },
);
