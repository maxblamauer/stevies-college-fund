/**
 * Household invites: a link for one email address, made by the household's owner, good for 7 days.
 * The security rules (firestore.rules, householdInvites) check the email, the expiry and the household.
 */

/** How long an invite works. The rules refuse anything longer. */
export const INVITE_DAYS = 7;

/** 24 characters from a cryptographic source (about 120 bits): a link can't be guessed. */
export function newInviteToken(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

/** An email as the rules compare it: trimmed and lower case */
export function normalEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Good enough to send an invite to: something@something, no spaces */
export function looksLikeEmail(email: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
}

/** The link to send: this app's address with the invite in the hash (never sent to a server) */
export function inviteLink(token: string, base = window.location.origin + window.location.pathname): string {
  return `${base}#join=${token}`;
}

/** The invite in an address's hash (#join=…), if there is one */
export function tokenFromHash(hash: string): string | null {
  const m = /(?:^#|&)join=([A-Za-z0-9]{20,64})(?:&|$)/.exec(hash);
  return m ? m[1] : null;
}

const KEY = 'pendingInvite';

/** Keeps an invite from the address through signing in (the hash is cleared so it isn't bookmarked or shared) */
export function rememberInviteFromAddress(): void {
  const token = tokenFromHash(window.location.hash);
  if (!token) return;
  sessionStorage.setItem(KEY, token);
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}

export function pendingInvite(): string | null {
  return sessionStorage.getItem(KEY);
}

export function forgetPendingInvite(): void {
  sessionStorage.removeItem(KEY);
}
