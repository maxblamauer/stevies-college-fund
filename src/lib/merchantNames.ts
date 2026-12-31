/** Short, readable store names from raw statement lines. */

/* ── Merchants ── */

const BRANDS: [RegExp, string][] = [
  [/\bAMZN\b|AMAZON/, 'Amazon'],
  [/\bUBER\s*\*?\s*EATS|UBEREATS/, 'Uber Eats'],
  [/\bUBER\b/, 'Uber'],
  [/APPLE\.COM|\bAPPLE\b/, 'Apple'],
  [/GOOGLE\s*\*/, 'Google'],
  [/NETFLIX/, 'Netflix'],
  [/SPOTIFY/, 'Spotify'],
  [/COSTCO/, 'Costco'],
  [/TIM\s*HORTON/, 'Tim Hortons'],
  [/STARBUCKS/, 'Starbucks'],
  [/MCDONALD/, "McDonald's"],
  [/WAL-?MART/, 'Walmart'],
  [/SHOPPERS\s*DRUG/, 'Shoppers Drug Mart'],
  [/CANADIAN\s*TIRE/, 'Canadian Tire'],
];

const PROVINCES = /\s+(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT|CA|USA?|[A-Z]{2})$/;

/** Statement line → upper-case words, with store numbers, codes and the province removed. */
function merchantWords(raw: string): string[] | string {
  const s0 = raw.toUpperCase().trim();
  for (const [re, name] of BRANDS) if (re.test(s0)) return name;
  const s = s0
    // A foreign purchase as BMO prints it: "MXN 250@0.0771234 STORE"
    .replace(/^[A-Z]{3}\s+[\d.,]+\s*@\s*[\d.]*\s*/, '')
    .replace(/^(SQ|TST|SP|PP|PAYPAL|IC|DD|WWW)\s*\*\s*/, '')
    .replace(/\*.*$/, '')
    .replace(/#\s*\d+.*$/, '')
    .replace(/\b(WWW\.|\.COM|\.CA)\b/g, ' ')
    .replace(/\S*\d\S*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(PROVINCES, '')
    .trim();
  return s.split(' ').filter((w) => w.length > 1);
}

const titleCase = (words: string[]) => words.map((w) => (w.length <= 3 && !/[AEIOU]/.test(w) ? w : w[0] + w.slice(1).toLowerCase())).join(' ');

export type MerchantNamer = (raw: string | undefined, fallback: string) => string;

/**
 * Names merchants from raw statement lines: "COSTCO WHOLESALE #1234 OTTAWA ON" → "Costco",
 * "SQ *BLUE DOOR CAFE" → "Blue Door Cafe". It learns city names from the lines themselves:
 * a last word that follows two or more different merchants is a place, and is dropped.
 */
export function merchantNamer(txns: { description?: string }[]): MerchantNamer {
  const before = new Map<string, Set<string>>();
  for (const t of txns) {
    if (!t.description) continue;
    const w = merchantWords(t.description);
    if (typeof w === 'string' || w.length < 2) continue;
    const last = w[w.length - 1];
    if (!before.has(last)) before.set(last, new Set());
    before.get(last)!.add(w[0]);
  }
  const places = new Set([...before].filter(([, firsts]) => firsts.size >= 2).map(([w]) => w));
  const cache = new Map<string, string>();
  return (raw, fallback) => {
    if (!raw || !raw.trim()) return fallback;
    const hit = cache.get(raw);
    if (hit) return hit;
    const w = merchantWords(raw);
    let name: string;
    if (typeof w === 'string') name = w;
    else {
      let words = w;
      // Keep the place when it is part of the name: "Air Canada" is not "Air"
      while (words.length > 1 && places.has(words[words.length - 1]) && !(words.length === 2 && words[0].length <= 3)) words = words.slice(0, -1);
      if (words.length > 3) words = words.slice(0, 3);
      name = words.length ? titleCase(words) : fallback;
    }
    cache.set(raw, name);
    return name;
  };
}
