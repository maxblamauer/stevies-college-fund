import { collection, getDocs, query, where, writeBatch, type DocumentReference, type Firestore, type QueryDocumentSnapshot, type WriteBatch } from 'firebase/firestore';

/** Firestore refuses a batch with more than 500 writes */
const BATCH_LIMIT = 500;
/** Firestore's limit on values in a where(..., 'in', ...) query */
const IN_LIMIT = 30;

/** Write to every item, 500 per batch, so a big list doesn't fail as one oversized batch. */
export async function writeInBatches<T>(db: Firestore, items: T[], write: (batch: WriteBatch, item: T) => void): Promise<void> {
  for (let i = 0; i < items.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    for (const item of items.slice(i, i + BATCH_LIMIT)) write(batch, item);
    await batch.commit();
  }
}

export function deleteAll(db: Firestore, refs: DocumentReference[]): Promise<void> {
  return writeInBatches(db, refs, (batch, ref) => batch.delete(ref));
}

/** The household's transactions that belong to any of these statements, without reading the rest. */
export async function transactionsOfStatements(db: Firestore, householdId: string, statementIds: string[]): Promise<QueryDocumentSnapshot[]> {
  const txns = collection(db, 'households', householdId, 'transactions');
  const docs: QueryDocumentSnapshot[] = [];
  for (let i = 0; i < statementIds.length; i += IN_LIMIT) {
    const snap = await getDocs(query(txns, where('statementId', 'in', statementIds.slice(i, i + IN_LIMIT))));
    docs.push(...snap.docs);
  }
  return docs;
}
