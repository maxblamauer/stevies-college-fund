import { addDoc, collection, getDocs, query, updateDoc, where, type DocumentData } from 'firebase/firestore';
import { db } from '../firebase';
import { writeInBatches } from './batchWrites';

/** Remember a store's category (Settings › Categories › Store rules), or change the one it has. */
export async function saveMerchantMapping(householdId: string, pattern: string, category: string, cardProfileId?: string): Promise<void> {
  const snap = await getDocs(query(
    collection(db, 'households', householdId, 'categoryMappings'),
    where('merchantPattern', '==', pattern),
  ));
  if (!snap.empty) {
    await updateDoc(snap.docs[0].ref, { category });
  } else {
    await addDoc(collection(db, 'households', householdId, 'categoryMappings'), {
      merchantPattern: pattern,
      category,
      ...(cardProfileId ? { cardProfileId } : {}),
    });
  }
}

/** Same-store purchases still unconfirmed get the category too (and stay unconfirmed). */
export async function applyMappingToUnconfirmed(
  householdId: string,
  pattern: string,
  category: string,
  isLocked: (t: DocumentData) => boolean,
): Promise<void> {
  const snap = await getDocs(query(
    collection(db, 'households', householdId, 'transactions'),
    where('confirmed', '==', false),
  ));
  const matches = snap.docs.filter((d) => {
    const data = d.data();
    return !isLocked(data) && String(data.description ?? '').toLowerCase().includes(pattern.toLowerCase());
  });
  await writeInBatches(db, matches, (batch, d) => batch.update(d.ref, { category }));
}
