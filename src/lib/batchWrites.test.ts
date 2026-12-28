import { beforeEach, describe, expect, it, vi } from 'vitest';

const commits: string[][] = [];
const queries: unknown[][] = [];
vi.mock('firebase/firestore', () => ({
  writeBatch: () => {
    const ops: string[] = [];
    return { delete: (ref: string) => ops.push(ref), update: (ref: string) => ops.push(ref), commit: async () => { commits.push(ops); } };
  },
  collection: (...path: unknown[]) => path.slice(1).join('/'),
  where: (_field: string, _op: string, values: unknown[]) => values,
  query: (_col: unknown, values: unknown[]) => values,
  getDocs: async (values: unknown[]) => {
    queries.push(values);
    return { docs: values.map((id) => ({ id: `txn-of-${id}` })) };
  },
}));

import { deleteAll, transactionsOfStatements, writeInBatches } from './batchWrites';
import type { DocumentReference, Firestore } from 'firebase/firestore';

const db = {} as Firestore;
const refs = (n: number) => Array.from({ length: n }, (_, i) => `ref${i}`) as unknown as DocumentReference[];

beforeEach(() => {
  commits.length = 0;
  queries.length = 0;
});

describe('writeInBatches', () => {
  it('splits writes into batches of at most 500', async () => {
    await deleteAll(db, refs(1201));
    expect(commits.map((c) => c.length)).toEqual([500, 500, 201]);
    expect(commits.flat()).toEqual(refs(1201));
  });

  it('commits nothing for an empty list', async () => {
    await writeInBatches(db, [], () => undefined);
    expect(commits).toEqual([]);
  });
});

describe('transactionsOfStatements', () => {
  it('asks for at most 30 statements per query and returns every match', async () => {
    const ids = Array.from({ length: 65 }, (_, i) => `s${i}`);
    const docs = await transactionsOfStatements(db, 'h1', ids);
    expect(queries.map((q) => q.length)).toEqual([30, 30, 5]);
    expect(docs).toHaveLength(65);
  });

  it('makes no query for no statements', async () => {
    expect(await transactionsOfStatements(db, 'h1', [])).toEqual([]);
    expect(queries).toEqual([]);
  });
});
