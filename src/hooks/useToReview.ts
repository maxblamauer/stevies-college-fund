import { useCallback, useEffect, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { isPayment } from '../lib/payments';
import { buildStatementYearMap, transactionYear, type MonthBasis } from '../lib/spendingMonth';

export interface ReviewTxn {
  id: string;
  statementId: string;
  transDate: string;
  description: string;
  amount: number;
  isCredit: boolean;
  cardholder: string;
  category: string;
  cardProfileId?: string;
}

/**
 * Purchases still to confirm, newest first, across the household: the "to review" count in the tabs
 * and the list the review window steps through. Closed years are read-only, so theirs are left out.
 */
export function useToReview(householdId: string | null, closedYears: string[], monthBasis: MonthBasis, refreshKey: number) {
  const [items, setItems] = useState<ReviewTxn[]>([]);
  const [cardLabels, setCardLabels] = useState<Map<string, string>>(new Map());
  const [version, setVersion] = useState(0);
  // Whether a purchase is in a closed (read-only) year
  const [isLocked, setIsLocked] = useState<(t: { statementId?: string; transDate?: string }) => boolean>(() => () => false);
  const closedKey = closedYears.join(',');

  useEffect(() => {
    if (!householdId) return;
    let alive = true;
    const col = (name: string) => collection(db, 'households', householdId, name);
    Promise.all([
      getDocs(query(col('transactions'), where('confirmed', '==', false))),
      closedKey ? getDocs(col('statements')) : Promise.resolve(null),
      getDocs(col('cardProfiles')),
    ])
      .then(([txnSnap, stmtSnap, cardSnap]) => {
        if (!alive) return;
        const closed = new Set(closedKey ? closedKey.split(',') : []);
        const yearOf = buildStatementYearMap(
          stmtSnap ? stmtSnap.docs.map((d) => ({ id: d.id, statementDate: String(d.get('statementDate') ?? ''), periodStart: d.get('periodStart'), periodEnd: d.get('periodEnd') })) : [],
          monthBasis,
        );
        const locked = (t: { statementId?: string; transDate?: string }) => closed.has(transactionYear(t, yearOf));
        setIsLocked(() => locked);
        setItems(txnSnap.docs
          .map((d) => ({ id: d.id, ...d.data() } as ReviewTxn))
          .filter((t) => !isPayment(t) && !locked(t))
          .sort((a, b) => b.transDate.localeCompare(a.transDate)));
        setCardLabels(new Map(cardSnap.docs.map((d) => [d.id, String(d.get('cardLabel') ?? '')])));
      })
      .catch((err) => console.error('Failed to load purchases to review:', err));
    return () => { alive = false; };
  }, [householdId, closedKey, monthBasis, refreshKey, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { items, cardLabels, isLocked, reload };
}
