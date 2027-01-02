import { DemoLock } from '../../components/ui/Locked';
import { useEffect, useMemo, useState } from 'react';
import { Timestamp, addDoc, collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { useClaudeAccess } from '../../lib/claudeAccess';
import { ImageUp, Keyboard } from 'lucide-react';
import { db, functions } from '../../firebase';
import { Modal } from '../../components/ui/Modal';
import { FilterSelect } from '../../components/ui/FilterSelect';
import { allCategories } from '../../lib/categoryGroups';
import { categorizeTransaction, type CategoryMapping } from '../../lib/categorize';
import { cycleFor, openStatementId } from '../../lib/openCycle';
import { useDialogs } from '../../components/ui/dialogContext';
import { todayIso } from '../../lib/cycle';
import { StevieLoader } from '../../components/ui/StevieLoader';

interface Props {
  open: boolean;
  onClose: () => void;
  householdId: string;
  /** The card the filter bar is on, to start with */
  initialCard?: string;
  onAdded: () => void;
}

interface Card { id: string; label: string; cardholders: string[] }
interface Draft { date: string; description: string; amount: number; isCredit: boolean; category: string; confirmed: boolean }
interface ScreenshotLine { date: string; description: string; amount: number; isPending: boolean; isCredit: boolean }
interface ScreenshotResult { transactions: ScreenshotLine[]; skipped: { date: string; description: string; amount: number; reason: string }[] }

const money = (n: number) => n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });

/** A phone screenshot made smaller (and JPEG) before it's sent: quicker, and well under the size limit. */
async function shrinkImage(file: File): Promise<{ base64: string; mediaType: 'image/jpeg' }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  return { base64: dataUrl.slice(dataUrl.indexOf(',') + 1), mediaType: 'image/jpeg' };
}

function errorText(err: unknown): string {
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
  const message = err instanceof Error ? err.message : '';
  if (code === 'functions/permission-denied' || code === 'functions/resource-exhausted' || code === 'functions/failed-precondition') {
    return message || 'Claude couldn’t read it. Try again later.';
  }
  return 'Couldn’t read that screenshot. Try again, or type the purchases in.';
}

/**
 * Adding purchases the statement doesn't have yet: typed in, or read from a screenshot of the bank's
 * app. They go into the card's current (open) statement, like purchase alerts, and the statement
 * replaces them when it's uploaded: each one it matches keeps its category.
 */
export function AddPurchase({ open, onClose, householdId, initialCard, onAdded }: Props) {
  const dialogs = useDialogs();
  const claude = useClaudeAccess(householdId);
  const [mode, setMode] = useState<'type' | 'screenshot'>('type');
  const [cards, setCards] = useState<Card[]>([]);
  const [lastEnds, setLastEnds] = useState<Map<string, string>>(new Map());
  const [mappings, setMappings] = useState<CategoryMapping[]>([]);
  const [existing, setExisting] = useState<{ date: string; description: string; amount: number; cardProfileId?: string }[]>([]);
  const [card, setCard] = useState('');
  const [person, setPerson] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Typed in
  const [date, setDate] = useState(todayIso());
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [isCredit, setIsCredit] = useState(false);
  const [category, setCategory] = useState('Other');
  const [categoryPicked, setCategoryPicked] = useState(false);

  // From a screenshot
  const [read, setRead] = useState<ScreenshotResult | null>(null);
  const [keep, setKeep] = useState<Set<number>>(new Set());

  useEffect(() => {
    if (!open) return;
    setError(''); setRead(null); setKeep(new Set());
    setDate(todayIso()); setDescription(''); setAmount(''); setIsCredit(false); setCategory('Other'); setCategoryPicked(false);
    const col = (name: string) => collection(db, 'households', householdId, name);
    Promise.all([getDocs(col('cardProfiles')), getDocs(col('statements')), getDocs(col('categoryMappings')), getDocs(col('transactions'))])
      .then(([cardSnap, stmtSnap, mapSnap, txnSnap]) => {
        const list = cardSnap.docs.map((d) => ({
          id: d.id,
          label: String(d.get('cardLabel') ?? 'Card'),
          cardholders: Array.isArray(d.get('cardholders')) ? (d.get('cardholders') as string[]) : [],
        }));
        setCards(list);
        const first = list.find((c) => c.id === initialCard) ?? list[0];
        setCard(first?.id ?? '');
        setPerson(first?.cardholders[0] ?? '');
        const ends = new Map<string, string>();
        for (const s of stmtSnap.docs) {
          if (s.get('status') === 'in-progress') continue;
          const id = String(s.get('cardProfileId') ?? '');
          const end = String(s.get('periodEnd') ?? '');
          if (id && end > (ends.get(id) ?? '')) ends.set(id, end);
        }
        setLastEnds(ends);
        setMappings(mapSnap.docs.map((d) => d.data() as CategoryMapping));
        // Recent purchases, so the screenshot reader leaves out ones already here
        const since = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
        setExisting(txnSnap.docs
          .map((d) => ({ date: String(d.get('transDate') ?? ''), description: String(d.get('description') ?? ''), amount: Number(d.get('amount') ?? 0), cardProfileId: d.get('cardProfileId') as string | undefined }))
          .filter((t) => t.date >= since));
      })
      .catch((err) => { console.error('Add purchase: load failed', err); setError('Couldn’t load your cards. Try again.'); });
  }, [open, householdId, initialCard]);

  const cardInfo = cards.find((c) => c.id === card);
  const lastEnd = lastEnds.get(card) ?? null;
  const lastEndLabel = lastEnd ? new Date(`${lastEnd}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }) : '';

  // A category from the store's name, until one is picked by hand
  useEffect(() => {
    if (categoryPicked || !description.trim()) return;
    setCategory(categorizeTransaction(description, mappings).category);
  }, [description, mappings, categoryPicked]);

  /** Into the card's open statement for that day, making the statement if it's the first */
  const save = async (drafts: Draft[], source: 'manual' | 'screenshot'): Promise<{ added: number; onStatement: number }> => {
    let added = 0;
    let onStatement = 0;
    const made = new Set<string>();
    for (const d of drafts) {
      const cycle = cycleFor(lastEnd, d.date);
      if (!cycle) { onStatement++; continue; }
      const statementId = openStatementId(card, cycle);
      const ref = doc(db, 'households', householdId, 'statements', statementId);
      if (!made.has(statementId)) {
        made.add(statementId);
        const snap = await getDoc(ref);
        if (!snap.exists()) {
          await setDoc(ref, {
            status: 'in-progress', source, filename: 'Added by hand',
            statementDate: cycle.periodEnd, periodStart: cycle.periodStart, periodEnd: cycle.periodEnd,
            totalBalance: 0, cardProfileId: card, uploadedAt: Timestamp.now(),
          });
        }
      }
      await addDoc(collection(db, 'households', householdId, 'transactions'), {
        statementId, transDate: d.date, postingDate: d.date,
        description: d.description.trim().slice(0, 120), amount: Math.round(d.amount * 100) / 100,
        isCredit: d.isCredit, cardholder: person, category: d.category, confirmed: d.confirmed,
        source, cardProfileId: card,
      });
      added++;
    }
    return { added, onStatement };
  };

  const addTyped = async () => {
    const value = Number(amount);
    if (!description.trim()) { setError('Add the store’s name.'); return; }
    if (!Number.isFinite(value) || value <= 0) { setError('Add the amount.'); return; }
    if (lastEnd && date <= lastEnd) { setError(`That day is on the statement that ended ${lastEndLabel}. Recheck that statement to add to it.`); return; }
    setBusy(true); setError('');
    try {
      // Typed in by someone who knows what it was: no need to review it again
      await save([{ date, description, amount: value, isCredit, category, confirmed: true }], 'manual');
      onAdded();
      dialogs.notify(`${description.trim()} added`);
      onClose();
    } catch (err) {
      console.error('Add purchase failed:', err);
      setError('Couldn’t save it. Try again.');
    } finally { setBusy(false); }
  };

  const readScreenshot = async (file: File) => {
    setBusy(true); setError(''); setRead(null);
    try {
      const { base64, mediaType } = await shrinkImage(file);
      const call = httpsCallable<unknown, ScreenshotResult>(functions, 'extractScreenshot', { timeout: 120_000 });
      const res = await call({
        imageBase64: base64, mediaType,
        existingTransactions: existing.filter((t) => !t.cardProfileId || t.cardProfileId === card).map(({ date: d, description: s, amount: a }) => ({ date: d, description: s, amount: a })),
      });
      setRead(res.data);
      // Pending ones can still change or drop off, so they start unticked
      setKeep(new Set(res.data.transactions.map((t, i) => (t.isPending ? -1 : i)).filter((i) => i >= 0)));
    } catch (err) {
      console.error('Screenshot read failed:', err);
      setError(errorText(err));
    } finally { setBusy(false); }
  };

  const addRead = async () => {
    if (!read) return;
    setBusy(true); setError('');
    try {
      const drafts = read.transactions.filter((_, i) => keep.has(i)).map((t) => {
        const c = categorizeTransaction(t.description, mappings);
        // Stores with a rule are confirmed; the rest wait in review
        return { date: t.date, description: t.description, amount: t.amount, isCredit: t.isCredit, category: c.category, confirmed: c.confirmed };
      });
      const { added, onStatement } = await save(drafts, 'screenshot');
      onAdded();
      if (added > 0) dialogs.notify(`${added} purchase${added === 1 ? '' : 's'} added`);
      if (onStatement > 0) setError(`${onStatement} ${onStatement === 1 ? 'was' : 'were'} from before ${lastEndLabel}, already on a statement, so ${onStatement === 1 ? 'it was' : 'they were'} left out.`);
      else onClose();
      setRead(null);
    } catch (err) {
      console.error('Add from screenshot failed:', err);
      setError('Couldn’t save them. Try again.');
    } finally { setBusy(false); }
  };

  const categoryOptions = useMemo(() => allCategories().filter((c) => c !== 'Payment').map((c) => ({ value: c, label: c })), []);
  const ticked = read ? read.transactions.filter((_, i) => keep.has(i)).length : 0;

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title="Add purchases"
      description={lastEnd
        ? `For purchases after ${lastEndLabel}, when the last ${cardInfo?.label ?? ''} statement ended. When the statement comes, it replaces them.`
        : 'They go into the card’s current statement, and the statement replaces them when it’s uploaded.'}
      panelClassName="add-purchase"
      closeOnBackdropClick={!busy}
    >
      {/* Screenshots are read by Claude: without it, typing is the only way, so no tabs */}
      {claude && <div className="add-mode" role="tablist" aria-label="How to add">
        <button type="button" role="tab" aria-selected={mode === 'type'} className={mode === 'type' ? 'is-on' : ''} onClick={() => setMode('type')}>
          <Keyboard size={15} aria-hidden="true" /> Type it in
        </button>
        <button type="button" role="tab" aria-selected={mode === 'screenshot'} className={mode === 'screenshot' ? 'is-on' : ''} onClick={() => setMode('screenshot')}>
          <ImageUp size={15} aria-hidden="true" /> From a screenshot
        </button>
      </div>}

      <div className="add-grid">
        {cards.length > 1 && (
          <label className="add-field">
            <span>Card</span>
            <FilterSelect className="filter-pill" value={card} onChange={(v) => { setCard(v); setPerson(cards.find((c) => c.id === v)?.cardholders[0] ?? ''); }}
              options={cards.map((c) => ({ value: c.id, label: c.label }))} />
          </label>
        )}
        {(cardInfo?.cardholders.length ?? 0) > 1 && (
          <label className="add-field">
            <span>Who</span>
            <FilterSelect className="filter-pill" value={person} onChange={setPerson}
              options={cardInfo!.cardholders.map((n) => ({ value: n, label: n.split(' ')[0] || n }))} />
          </label>
        )}
      </div>

      {mode === 'type' ? (
        <div className="add-grid">
          <label className="add-field add-field--wide">
            <span>Store</span>
            <input className="add-input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Costco" autoComplete="off" />
          </label>
          <label className="add-field">
            <span>Amount</span>
            <input className="add-input money" type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
          </label>
          <label className="add-field">
            <span>Day</span>
            <input className="add-input" type="date" value={date} min={lastEnd ?? undefined} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="add-field add-field--wide">
            <span>Category</span>
            <FilterSelect className="filter-pill" value={category} onChange={(v) => { setCategory(v); setCategoryPicked(true); }} options={categoryOptions} />
          </label>
          <label className="add-check add-field--wide">
            <input type="checkbox" checked={isCredit} onChange={(e) => setIsCredit(e.target.checked)} />
            <span>A refund (money back on the card)</span>
          </label>
        </div>
      ) : read ? (
        <div className="add-read">
          {read.transactions.length === 0 ? (
            <p className="hint">Nothing new in that screenshot.</p>
          ) : (
            <ul className="add-read-list">
              {read.transactions.map((t, i) => (
                <li key={i}>
                  <label>
                    <input type="checkbox" checked={keep.has(i)} onChange={() => setKeep((k) => { const n = new Set(k); if (n.has(i)) n.delete(i); else n.add(i); return n; })} />
                    <span className="add-read-desc">{t.description}{t.isPending && <em> · pending</em>}</span>
                    <span className="add-read-date">{new Date(`${t.date}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}</span>
                    <span className="add-read-amt money">{t.isCredit ? '−' : ''}{money(t.amount)}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {read.skipped.length > 0 && (
            <p className="hint">Left out {read.skipped.length} already here: {read.skipped.slice(0, 3).map((s) => s.description).join(', ')}{read.skipped.length > 3 ? '…' : ''}</p>
          )}
        </div>
      ) : (
        busy ? (
          <div className="add-drop is-busy"><StevieLoader size="sm" label="Reading the screenshot…" /></div>
        ) : (
        <label className="add-drop">
          <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void readScreenshot(f); }} />
          <ImageUp size={22} aria-hidden="true" />
          <strong>Choose a screenshot</strong>
          <span>Of the card’s recent activity in your bank’s app. Purchases already here are left out.</span>
        </label>
        )
      )}

      {error && <p className="add-error" role="alert">{error}</p>}

      <div className="add-actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        {mode === 'type' && (
          <DemoLock><button type="button" className="btn btn-save" onClick={() => void addTyped()} disabled={busy || !card}>Add purchase</button></DemoLock>
        )}
        {mode === 'screenshot' && read && read.transactions.length > 0 && (
          <DemoLock><button type="button" className="btn btn-save" onClick={() => void addRead()} disabled={busy || ticked === 0 || !card}>
            Add {ticked}
          </button></DemoLock>
        )}
      </div>
    </Modal>
  );
}
