/**
 * Re-checking a statement that's already uploaded: read its PDF again (with today's parser) and compare
 * with what's saved. Lines that match stay as they are, with every edit kept. A saved line whose amount
 * or name was read wrong is corrected. Lines the old parser missed are added. Nothing is removed unless
 * the person asks.
 */

export interface SavedLine {
  id: string;
  transDate: string;
  postingDate: string;
  description: string;
  amount: number;
  isCredit: boolean;
}

export interface StatementLine {
  transDate: string;
  postingDate: string;
  description: string;
  amount: number;
  isCredit: boolean;
}

export interface Correction<P> {
  id: string;
  from: { description: string; amount: number };
  to: P;
}

export interface Recheck<P extends StatementLine> {
  same: number;
  corrected: Correction<P>[];
  /** On the statement, not saved: to add */
  missing: P[];
  /** Saved, not on the statement: kept unless the person chooses to remove them */
  extra: SavedLine[];
}

const cents = (n: number) => Math.round(n * 100);

/** Comparable form of a line: no foreign amount in front ("MXN 250@0.0771"), spaces and case evened out */
function norm(description: string): string {
  return description
    .toUpperCase()
    .replace(/^[A-Z]{3}\s+[\d.,]+\s*@\s*[\d.]*\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The same purchase, read differently: one name is the start of the other, or it was cut off entirely */
function sameStore(a: string, b: string): boolean {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return true;
  if (x.startsWith(y) || y.startsWith(x)) return true;
  const first = (s: string) => s.split(' ').find((w) => w.length >= 3) ?? s;
  return first(x) === first(y);
}

export function recheckStatement<P extends StatementLine>(saved: SavedLine[], statement: P[]): Recheck<P> {
  const usedSaved = new Set<number>();
  const usedLine = new Set<number>();

  // 1. Exactly the same: same day, amount, direction and name
  statement.forEach((l, i) => {
    const j = saved.findIndex((s, k) => !usedSaved.has(k)
      && s.transDate === l.transDate
      && s.isCredit === l.isCredit
      && cents(s.amount) === cents(l.amount)
      && norm(s.description) === norm(l.description));
    if (j >= 0) { usedSaved.add(j); usedLine.add(i); }
  });
  const same = usedLine.size;

  // 2. The same purchase read wrong before: same dates and store, different amount or name
  const corrected: Correction<P>[] = [];
  statement.forEach((l, i) => {
    if (usedLine.has(i)) return;
    const j = saved.findIndex((s, k) => !usedSaved.has(k)
      && s.transDate === l.transDate
      && s.postingDate === l.postingDate
      && s.isCredit === l.isCredit
      && sameStore(s.description, l.description));
    if (j < 0) return;
    usedSaved.add(j);
    usedLine.add(i);
    corrected.push({ id: saved[j].id, from: { description: saved[j].description, amount: saved[j].amount }, to: l });
  });

  return {
    same,
    corrected,
    missing: statement.filter((_, i) => !usedLine.has(i)),
    extra: saved.filter((_, k) => !usedSaved.has(k)),
  };
}
