/**
 * Take personal details out of a statement's text before it goes to Claude. Claude needs the purchases,
 * dates, totals, cardholder names and each card's last four digits; it doesn't need full card or account
 * numbers, the mailing address or email addresses. Used by the app before sending, and by the server
 * again before calling Claude, so an older copy of the app can't send them either.
 */

// A Canadian postal code: A1A 1A1 (the letters Canada Post uses)
const POSTAL = String.raw`[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d`;
// A mailing address: a street number, then up to a line's worth of street, unit and city, then a postal code
const ADDRESS = new RegExp(String.raw`\b\d{1,6}[A-Za-z]?\s[^\n]{2,80}?\b${POSTAL}\b`, 'gi');
const POSTAL_ONLY = new RegExp(String.raw`\b${POSTAL}\b`, 'gi');
// Eight or more digits in a row, maybe grouped by spaces or dashes, maybe partly masked: card, account
// and reference numbers. The last four stay, since the app uses them to tell whose card it is.
const LONG_NUMBER = /\b(?:[\dX*•][ -]?){7,}\d{4}\b/gi;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

export function redactStatementText(text: string): string {
  return text
    .replace(EMAIL, '[email]')
    .replace(ADDRESS, '[address]')
    .replace(POSTAL_ONLY, '[postal code]')
    .replace(LONG_NUMBER, (m) => {
      const digits = m.replace(/\D/g, '');
      // Only numbers: a run of masks with no digits before the last four is already safe as it is
      return digits.length >= 8 ? `XXXX XXXX XXXX ${digits.slice(-4)}` : m;
    });
}
