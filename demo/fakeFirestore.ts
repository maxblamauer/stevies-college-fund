/**
 * Demo mode only (npm run demo): an in-memory stand-in for the parts of firebase/firestore the app
 * uses, filled with made-up data from ./seed. Never part of the real build.
 */
import { seed } from './seed';

type Data = Record<string, unknown>;
const store = new Map<string, Data>(); // full path → fields
let autoId = 0;

export class Timestamp {
  constructor(public seconds: number, public nanoseconds = 0) {}
  static now() { return Timestamp.fromMillis(Date.now()); }
  static fromDate(d: Date) { return Timestamp.fromMillis(d.getTime()); }
  static fromMillis(ms: number) { return new Timestamp(Math.floor(ms / 1000), (ms % 1000) * 1e6); }
  toMillis() { return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6); }
  toDate() { return new Date(this.toMillis()); }
}

const DELETE = Symbol('delete');
type ArrayOp = { kind: 'union' | 'remove'; values: unknown[] };
const isArrayOp = (v: unknown): v is ArrayOp => !!v && typeof v === 'object' && 'kind' in v && 'values' in v;
export const deleteField = () => DELETE;
export const arrayUnion = (...values: unknown[]): ArrayOp => ({ kind: 'union', values });
export const arrayRemove = (...values: unknown[]): ArrayOp => ({ kind: 'remove', values });

export type Firestore = { type: 'firestore' };
const DB: Firestore = { type: 'firestore' };
export const initializeFirestore = () => DB;
export const getFirestore = () => DB;
export const persistentLocalCache = () => ({});
export const persistentMultipleTabManager = () => ({});
export const terminate = async () => {};
export const clearIndexedDbPersistence = async () => {};

export class DocumentReference {
  type = 'document' as const;
  constructor(public path: string) {}
  get id() { return this.path.split('/').pop()!; }
  get parent() { return new CollectionReference(this.path.split('/').slice(0, -1).join('/')); }
}
export class CollectionReference {
  type = 'collection' as const;
  constructor(public path: string) {}
  get id() { return this.path.split('/').pop()!; }
}
type Clause = { kind: 'where'; field: string; op: string; value: unknown } | { kind: 'orderBy'; field: string; dir: 'asc' | 'desc' };
class Query { constructor(public col: CollectionReference, public clauses: Clause[]) {} }

const join = (base: { path: string } | Firestore, segs: string[]) =>
  ['path' in base ? base.path : '', ...segs].filter(Boolean).join('/');

export function collection(base: Firestore | DocumentReference, ...segs: string[]) {
  return new CollectionReference(join(base, segs));
}
export function doc(base: Firestore | CollectionReference | DocumentReference, ...segs: string[]) {
  if (base instanceof CollectionReference && segs.length === 0) return new DocumentReference(`${base.path}/demo${++autoId}`);
  return new DocumentReference(join(base, segs));
}
export const where = (field: string, op: string, value: unknown): Clause => ({ kind: 'where', field, op, value });
export const orderBy = (field: string, dir: 'asc' | 'desc' = 'asc'): Clause => ({ kind: 'orderBy', field, dir });
export const query = (col: CollectionReference, ...clauses: Clause[]) => new Query(col, clauses);

function getField(data: Data, field: string): unknown {
  return field.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Data)[k] : undefined), data);
}

export class DocumentSnapshot {
  constructor(public ref: DocumentReference, private fields: Data | undefined) {}
  get id() { return this.ref.id; }
  exists() { return this.fields !== undefined; }
  data() { return this.fields ? clone(this.fields) : undefined; }
  get(field: string) { return this.fields ? getField(this.fields, field) : undefined; }
  metadata = { fromCache: false, hasPendingWrites: false };
}
export type QueryDocumentSnapshot = DocumentSnapshot;
class QuerySnapshot {
  constructor(public docs: DocumentSnapshot[]) {}
  get size() { return this.docs.length; }
  get empty() { return this.docs.length === 0; }
  forEach(fn: (d: DocumentSnapshot) => void) { this.docs.forEach(fn); }
}

/** A deep copy that keeps Timestamps as they are, at any depth (structuredClone drops their methods) */
const copy = (v: unknown): unknown => {
  if (v instanceof Timestamp) return v;
  if (Array.isArray(v)) return v.map(copy);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copy(x)]));
  return v;
};
const clone = (d: Data) => copy(d) as Data;

function readDoc(ref: DocumentReference) {
  const d = store.get(ref.path);
  return new DocumentSnapshot(ref, d ? clone(d) : undefined);
}
function runQuery(q: CollectionReference | Query) {
  const col = q instanceof Query ? q.col : q;
  const clauses = q instanceof Query ? q.clauses : [];
  const depth = col.path.split('/').length + 1;
  let docs = [...store.entries()]
    .filter(([p]) => p.startsWith(`${col.path}/`) && p.split('/').length === depth)
    .map(([p, d]) => new DocumentSnapshot(new DocumentReference(p), clone(d)));
  for (const c of clauses) {
    if (c.kind === 'where') {
      docs = docs.filter((d) => {
        const v = d.get(c.field);
        if (c.op === '==') return v === c.value;
        if (c.op === 'in') return (c.value as unknown[]).includes(v);
        if (c.op === '!=') return v !== c.value;
        throw new Error(`demo: where op ${c.op} not supported`);
      });
    } else {
      const s = c.dir === 'desc' ? -1 : 1;
      docs.sort((a, b) => String(a.get(c.field) ?? '').localeCompare(String(b.get(c.field) ?? '')) * s);
    }
  }
  return new QuerySnapshot(docs);
}

const listeners = new Set<() => void>();
const changed = () => queueMicrotask(() => listeners.forEach((l) => l()));
const later = <T>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 60));

export const getDoc = (ref: DocumentReference) => later(readDoc(ref));
export const getDocFromCache = (ref: DocumentReference) => Promise.resolve(readDoc(ref));
export const getDocs = (q: CollectionReference | Query) => later(runQuery(q));
export const getDocsFromCache = (q: CollectionReference | Query) => Promise.resolve(runQuery(q));

function applyFields(target: Data, fields: Data) {
  for (const [key, value] of Object.entries(fields)) {
    const parts = key.split('.');
    let obj = target;
    for (const p of parts.slice(0, -1)) {
      if (!obj[p] || typeof obj[p] !== 'object') obj[p] = {};
      obj = obj[p] as Data;
    }
    const last = parts[parts.length - 1];
    if (value === DELETE) delete obj[last];
    else if (isArrayOp(value)) {
      const cur = Array.isArray(obj[last]) ? (obj[last] as unknown[]) : [];
      obj[last] = value.kind === 'union'
        ? [...cur, ...value.values.filter((v) => !cur.includes(v))]
        : cur.filter((v) => !value.values.includes(v));
    } else obj[last] = value;
  }
}
/**
 * Sharing is off in the demo: no invites, role changes, removing or leaving, handing on or deleting the
 * household, or deleting an account. The app says so before it gets here (src/lib/demo.ts); this refuses
 * them anyway, as the real security rules would refuse anything not allowed.
 */
function sharingOff(path: string, fields: Data | null) {
  const refused = path.startsWith('householdInvites/')
    || (path.startsWith('users/') && fields === null)
    || (/^households\/[^/]+$/.test(path) && (fields === null || 'ownerId' in fields))
    || (/^households\/[^/]+\/members\/[^/]+$/.test(path) && (fields === null || 'role' in fields));
  if (refused) throw Object.assign(new Error('demo: sharing is turned off'), { code: 'permission-denied' });
}
function remove(ref: DocumentReference) {
  sharingOff(ref.path, null);
  store.delete(ref.path);
}
function write(ref: DocumentReference, fields: Data, mode: 'set' | 'merge' | 'update') {
  sharingOff(ref.path, fields);
  const existing = store.get(ref.path);
  if (mode === 'update' && !existing) throw new Error(`demo: no document at ${ref.path}`);
  const next = mode === 'set' ? {} : { ...(existing ?? {}) };
  applyFields(next, fields);
  store.set(ref.path, next);
}

export async function setDoc(ref: DocumentReference, data: Data, opts?: { merge?: boolean }) {
  write(ref, data, opts?.merge ? 'merge' : 'set'); changed();
}
export async function updateDoc(ref: DocumentReference, data: Data) { write(ref, data, 'update'); changed(); }
export async function deleteDoc(ref: DocumentReference) { remove(ref); changed(); }
export async function addDoc(col: CollectionReference, data: Data) {
  const ref = doc(col); write(ref, data, 'set'); changed(); return ref;
}
export type WriteBatch = ReturnType<typeof writeBatch>;
export function writeBatch(...args: [Firestore?]) {
  void args;
  const ops: (() => void)[] = [];
  // Checked when added, so a refused batch changes nothing
  const batch = {
    set(ref: DocumentReference, data: Data, opts?: { merge?: boolean }) { sharingOff(ref.path, data); ops.push(() => write(ref, data, opts?.merge ? 'merge' : 'set')); return batch; },
    update(ref: DocumentReference, data: Data) { sharingOff(ref.path, data); ops.push(() => write(ref, data, 'update')); return batch; },
    delete(ref: DocumentReference) { sharingOff(ref.path, null); ops.push(() => remove(ref)); return batch; },
    async commit() { ops.forEach((op) => op()); changed(); },
  };
  return batch;
}

export function onSnapshot(target: DocumentReference | CollectionReference | Query, next: (snap: never) => void) {
  const fire = () => next((target instanceof DocumentReference ? readDoc(target) : runQuery(target)) as never);
  listeners.add(fire);
  setTimeout(fire, 0);
  return () => { listeners.delete(fire); };
}

// Last, so Timestamp exists when the seed uses it
for (const [path, data] of seed()) store.set(path, data);
