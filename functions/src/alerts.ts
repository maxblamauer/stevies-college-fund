/**
 * Purchases from the bank's alert emails, before the statement arrives.
 * Pure helpers (tested in alerts.test.ts); the Firebase side is in alertIngest.ts.
 */
import { createHash, randomBytes } from 'node:crypto';

/* ── Connection keys ── */

/** A new key for a Gmail script to send alerts with. Only its hash is stored. */
export function newAlertKey(): string {
  return randomBytes(32).toString('base64url');
}

export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** "Bearer abc" → "abc"; anything malformed → null */
export function bearerKey(header: string | undefined): string | null {
  const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(header ?? '');
  return m ? m[1] : null;
}

/* ── Dates ── */

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const utc = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => iso(utc(day) + n * 86400000);

/** The calendar day in Toronto when an email arrived (the bank's day, not UTC's). */
export function torontoDay(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** Same day of the month, one month on; the 31st becomes the month's last day. */
function nextMonthSameDay(day: string): string {
  const y = +day.slice(0, 4);
  const m = +day.slice(5, 7); // 1-12
  const d = +day.slice(8, 10);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export interface Cycle { periodStart: string; periodEnd: string }

/**
 * The billing cycle a purchase on `day` falls in, worked out from the card's last statement:
 * cycles run from the day after one closing date to the same day next month.
 * Null when the purchase is on or before the last statement's end (it's already on a statement).
 */
export function cycleFor(lastPeriodEnd: string | null, day: string): Cycle | null {
  if (!ISO_DAY.test(day)) return null;
  if (!lastPeriodEnd || !ISO_DAY.test(lastPeriodEnd)) {
    // No statement yet: a calendar month
    const start = `${day.slice(0, 8)}01`;
    return { periodStart: start, periodEnd: addDays(nextMonthSameDay(start), -1) };
  }
  if (day <= lastPeriodEnd) return null;
  let end = lastPeriodEnd;
  for (let i = 0; i < 24; i++) {
    const next = nextMonthSameDay(end);
    if (day <= next) return { periodStart: addDays(end, 1), periodEnd: next };
    end = next;
  }
  return null;
}

/* ── Reading the email ── */

/** Keep what's useful from an alert email and drop links, so the text sent to Claude is small. */
export function alertText(subject: string, body: string): string {
  const cleaned = body
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
  return `Subject: ${subject}\n\n${cleaned}`.slice(0, 6000);
}

/** The household's saved category rules: the first pattern found in the description wins. */
export function categoryFromMappings(description: string, mappings: { merchantPattern: string; category: string }[]): string | null {
  const d = description.toLowerCase();
  for (const m of mappings) {
    if (m.merchantPattern && d.includes(m.merchantPattern.toLowerCase())) return m.category;
  }
  return null;
}

/** Sent from a bmo.com address: "BMO <alerts@bmo.com>", "x@notifications.bmo.com". Not "bmo.com.evil.io". */
export function isBmoSender(from: string): boolean {
  const m = /<([^>]+)>\s*$/.exec(from.trim());
  const address = (m ? m[1] : from).trim().toLowerCase();
  return /^[^@\s]+@([a-z0-9-]+\.)*bmo\.com$/.test(address);
}
