/**
 * When a statement is uploaded over purchases that came in from alert emails during the month:
 * the statement's lines become the record, and each one that matches an alert purchase keeps what
 * was done to it meanwhile (a fixed category, marked reimbursed). Then say what changed.
 */

export interface LivePurchase {
  transDate: string;
  amount: number;
  description: string;
  category: string;
  confirmed: boolean;
  reimbursed?: boolean;
  partialPayAmount?: number;
}

export interface StatementLine {
  transDate: string;
  amount: number;
  description: string;
  isCredit: boolean;
  category: string;
  confirmed: boolean;
  reimbursed?: boolean;
  partialPayAmount?: number;
}

export interface Reconciled<T extends StatementLine> {
  lines: (T & { reimbursed?: boolean; partialPayAmount?: number })[];
  summary: {
    matched: number;
    /** Matched, but the statement's amount differs (a tip, a hold, an exchange rate) */
    changed: { description: string; from: number; to: number }[];
    /** On the statement but not in the alerts: refunds, fees, interest, small purchases */
    statementOnly: { refunds: number; refundTotal: number; other: number };
    /** Came in as an alert but never charged: cancelled or declined */
    notCharged: { description: string; amount: number }[];
    /** Matched lines where a category fix or reimbursement carried over */
    kept: number;
  };
}

const DAY = 86400000;
const days = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY;
const cents = (n: number) => Math.round(n * 100);

/** First real word of a merchant, so "COSTCO WHOLESALE W534" and "Costco Burlington" agree. */
function merchantKey(description: string): string {
  const word = description.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).find((w) => w.length >= 3 && !/^\d+$/.test(w)) ?? '';
  return word.slice(0, 6);
}

export function reconcile<T extends StatementLine>(live: LivePurchase[], statement: T[]): Reconciled<T> {
  const lines: (T & { reimbursed?: boolean; partialPayAmount?: number })[] = statement.map((l) => ({ ...l }));
  const used = new Set<number>();
  const pairs: [LivePurchase, number][] = [];
  const unmatched: LivePurchase[] = [];

  // 1. Same amount within three days: the nearest date wins
  const rest: LivePurchase[] = [];
  for (const p of live) {
    let best = -1;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (used.has(i) || l.isCredit || cents(l.amount) !== cents(p.amount) || days(l.transDate, p.transDate) > 3) continue;
      if (best < 0 || days(l.transDate, p.transDate) < days(lines[best].transDate, p.transDate)) best = i;
    }
    if (best >= 0) { used.add(best); pairs.push([p, best]); } else rest.push(p);
  }

  // 2. Same merchant within four days, the statement a bit higher (a tip) or a small hold that became the real charge
  for (const p of rest) {
    const key = merchantKey(p.description);
    let best = -1;
    if (key) {
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (used.has(i) || l.isCredit || merchantKey(l.description) !== key || days(l.transDate, p.transDate) > 4) continue;
        const tipOrRate = l.amount >= p.amount * 0.9 && l.amount <= p.amount * 1.35 + 1;
        const hold = p.amount <= 2 && l.amount > p.amount;
        if (!tipOrRate && !hold) continue;
        if (best < 0 || days(l.transDate, p.transDate) < days(lines[best].transDate, p.transDate)) best = i;
      }
    }
    if (best >= 0) { used.add(best); pairs.push([p, best]); } else unmatched.push(p);
  }

  let kept = 0;
  const changed: Reconciled<T>['summary']['changed'] = [];
  for (const [p, i] of pairs) {
    const l = lines[i];
    let carried = false;
    // A category someone chose (or a saved rule picked) beats the statement's guess
    if (p.confirmed && p.category && p.category !== l.category) {
      l.category = p.category;
      l.confirmed = true;
      carried = true;
    }
    if (p.reimbursed) { l.reimbursed = true; carried = true; }
    else if (p.partialPayAmount != null && p.partialPayAmount > 0) { l.partialPayAmount = p.partialPayAmount; carried = true; }
    if (carried) kept += 1;
    if (cents(l.amount) !== cents(p.amount)) changed.push({ description: l.description, from: p.amount, to: l.amount });
  }

  const extra = lines.filter((_, i) => !used.has(i));
  const refunds = extra.filter((l) => l.isCredit && l.category !== 'Payment');
  return {
    lines,
    summary: {
      matched: pairs.length,
      changed,
      statementOnly: {
        refunds: refunds.length,
        refundTotal: Math.round(refunds.reduce((s, l) => s + l.amount, 0) * 100) / 100,
        other: extra.filter((l) => !l.isCredit).length,
      },
      notCharged: unmatched.map((p) => ({ description: p.description, amount: p.amount })),
      kept,
    },
  };
}
