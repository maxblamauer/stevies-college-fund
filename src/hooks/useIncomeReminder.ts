import { useEffect, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';

/**
 * True once the household has a card but no income yet, so a small dot can point the way to Income
 * (on the avatar, on Settings in its menu, and on Income in Settings). It goes away as soon as pay is
 * added, and never shows to someone who can't set things up.
 */
export function useIncomeReminder(householdId: string | null, canSetUp: boolean): boolean {
  const [cards, setCards] = useState<number | null>(null);
  const [income, setIncome] = useState<number | null>(null);

  useEffect(() => {
    if (!householdId || !canSetUp) return;
    const off1 = onSnapshot(collection(db, 'households', householdId, 'cardProfiles'), (s) => setCards(s.size), () => setCards(null));
    const off2 = onSnapshot(collection(db, 'households', householdId, 'incomeSources'), (s) => setIncome(s.size), () => setIncome(null));
    return () => { off1(); off2(); setCards(null); setIncome(null); };
  }, [householdId, canSetUp]);

  return canSetUp && cards !== null && income !== null && cards > 0 && income === 0;
}
