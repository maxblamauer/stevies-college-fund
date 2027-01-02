import { DemoLock, DemoLockField } from '../../components/ui/Locked';
import { DEMO_LOCK } from '../../lib/locks';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useDialogs } from '../../components/ui/dialogContext';
import { StatCard } from '../../components/ui/StatCard';
import { isPayment } from '../../lib/payments';
import { matchesSearch } from '../../lib/txnSearch';
import { collection, getDocs, getDocsFromCache, doc, updateDoc, deleteDoc, deleteField, query, where, orderBy } from 'firebase/firestore';
import { db } from '../../firebase';
import type { TxnFocus } from '../../types';
import { merchantNamer } from '../../lib/merchantNames';
import { extractMerchantPattern } from '../../lib/categorize';
import { applyMappingToUnconfirmed as applyMappingFor, saveMerchantMapping as saveMappingFor } from '../../lib/merchantRules';
import { PARENT_CATEGORY_NAMES, allCategories, transactionMatchesCategoryFilter } from '../../lib/categoryGroups';
import { FilterSelect } from '../../components/ui/FilterSelect';
import { BackButton } from '../../components/ui/BackButton';
import { ScopeBar } from '../../components/ui/ScopeBar';
import { statementOptions } from '../../lib/statementOptions';
import { peopleOptions } from '../../lib/peopleOptions';
import { Modal, ModalBodyPanel } from '../../components/ui/Modal';
import { buildStatementYearMap, spendingYear, statementDropdownLabel, transactionYear, type MonthBasis } from '../../lib/spendingMonth';
import { Check, Download, Lock, Plus, Receipt, Search, Tag, X } from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { CLAUDE_OFF, useClaudeAccess } from '../../lib/claudeAccess';
import { useSlowLoading } from '../../hooks/useSlowLoading';
import { knownTags } from '../../lib/tags';
import { TagTotalsWindow, TxnNoteEditor } from './TxnTags';
import { PurchaseSheet } from './PurchaseSheet';
import { csvFileName, downloadCsv, toCsv } from '../../lib/csv';
import { writeInBatches } from '../../lib/batchWrites';
import { withTimeout } from '../../lib/withTimeout';
import { cycleProgress, sameDayIn, shortDay } from '../../lib/cycle';

interface Transaction {
  id: string;
  statementId: string;
  transDate: string;
  postingDate: string;
  description: string;
  amount: number;
  isCredit: boolean;
  cardholder: string;
  category: string;
  confirmed: boolean;
  reimbursed?: boolean;
  partialPayAmount?: number;
  /** Marked "Expecting money back": paid for someone, waiting to be paid back */
  reimbursePending?: boolean;
  pendingSince?: string;
  cardProfileId?: string;
  note?: string;
  tags?: string[];
}

interface CardProfileInfo { id: string; cardLabel: string; bankName: string; }

interface StatementInfo {
  id: string;
  statementDate: string;
  periodStart: string;
  periodEnd: string;
  cardProfileId?: string;
  status?: string;
}

interface Props {
  /** Whether statements count in the month money was spent or the month the bill is paid */
  monthBasis: MonthBasis;
  onUpdate: () => void;
  initialCategory?: string;
  initialStatement?: string;
  initialCardholder?: string;
  initialCard?: string;
  /** From a dashboard click: one merchant and/or one day */
  initialMerchant?: TxnFocus['merchant'];
  initialDate?: string;
  /** Open showing only purchases still to confirm */
  initialUnconfirmed?: boolean;
  /** Set when a dashboard click brought you here */
  onBack?: () => void;
  /** Back shows on phones only (it was not opened from the dashboard; wide screens have the tabs) */
  phoneOnlyBack?: boolean;
  /** '' = all years */
  selectedYear: string;
  closedYears: string[];
  /** Years with statements, newest first, for the year picker */
  availableYears: string[];
  onYearChange: (year: string) => void;
  onCardChange?: (card: string) => void;
  /** Picks in the filter bar carry over to the Dashboard */
  onCardholderChange?: (cardholder: string) => void;
  onStatementChange?: (statement: string) => void;
  /** Open the one-at-a-time review, for one statement or all of them */
  onReview?: (statementId?: string) => void;
  /** Goes up when purchases were changed elsewhere */
  reloadSignal?: number;
  /** Open the window for adding purchases by hand or from a screenshot */
  onAdd?: () => void;
  /** Go to Statements, from the empty page before there are any purchases */
  onOpenStatements?: () => void;
  /** No card yet: the empty page's button opens card setup (only for those who can set one up) */
  onSetUpCard?: () => void;
  /** Purchases to review across the household (the tab's count), which the review row opens */
  toReviewCount?: number;
  householdId: string;
  stevieStatHighlight?: 'good' | 'bad' | null;
  excludeReimbursed?: boolean;
  /** Count reimbursed purchases again (turns off Exclude reimbursed) */
  onIncludeReimbursed?: () => void;
}

/** YYYY-MM-DD → "Mar 3, 2026" for table / mobile cards */
function formatTxnDisplayDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const y = parseInt(parts[0], 10);
  const mo = parseInt(parts[1], 10);
  const d = parseInt(parts[2], 10);
  if (!y || !mo || !d) return isoDate;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[mo - 1]} ${d}, ${y}`;
}

/** YYYY-MM-DD → "Mon, Mar 3" for the day headings over the list on phones */
function formatDayHeading(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
}

/** Rows drawn at first, and added by each "Show more" */
const ROWS_PER_PAGE = 50;

function fmtMoney(n: number): string {
  return n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });
}

function formatTxnAmount(amount: number, isCredit: boolean): string {
  const formatted = Math.abs(amount).toLocaleString('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return isCredit ? `-${formatted}` : formatted;
}

export function TransactionList({
  onUpdate,
  initialCategory = '',
  initialStatement = '',
  initialCardholder = '',
  initialCard = '',
  initialMerchant,
  initialDate,
  initialUnconfirmed,
  onBack,
  phoneOnlyBack,
  onOpenStatements,
  onSetUpCard,
  selectedYear,
  closedYears,
  availableYears,
  onYearChange,
  onCardChange,
  onCardholderChange,
  onStatementChange,
  onReview,
  reloadSignal,
  onAdd,
  toReviewCount,
  householdId,
  excludeReimbursed,
  onIncludeReimbursed,
  monthBasis,
}: Props) {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [filter, setFilter] = useState({
    category: initialCategory,
    cardholder: initialCardholder,
    card: initialCard,
    confirmed: initialUnconfirmed ? 'false' : '',
    // A single day is more specific than a statement; don't let the statement hide it
    statement: initialDate ? '' : initialStatement,
  });
  const [merchantFocus, setMerchantFocus] = useState(initialMerchant ?? null);
  const [dateFocus, setDateFocus] = useState(initialDate ?? '');
  const merchantLines = useMemo(() => new Set(merchantFocus?.descriptions ?? []), [merchantFocus]);
  const [rawTransactions, setAllTransactions] = useState<Transaction[]>([]);
  const [rawStatements, setStatements] = useState<StatementInfo[]>([]);
  const [cardProfiles, setCardProfiles] = useState<CardProfileInfo[]>([]);
  const [loading, setLoading] = useState(true);
  // Placeholder rows only for a wait long enough to notice: a quick load goes straight to the rows
  const slowLoading = useSlowLoading(loading);

  // Scope to the globally selected year (the year of each statement’s spending month)
  const yearByStatement = useMemo(
    () => buildStatementYearMap(rawStatements, monthBasis),
    [rawStatements, monthBasis],
  );
  const statements = useMemo(
    () => selectedYear
      ? rawStatements.filter((s) => spendingYear(s, monthBasis) === selectedYear)
      : rawStatements,
    [rawStatements, selectedYear, monthBasis],
  );
  const allTransactions = useMemo(
    () => selectedYear
      ? rawTransactions.filter((t) => transactionYear(t, yearByStatement) === selectedYear)
      : rawTransactions,
    [rawTransactions, selectedYear, yearByStatement],
  );
  const closedYearSet = useMemo(() => new Set(closedYears), [closedYears]);
  /** Transactions in a closed year are read-only */
  const isLocked = (t: { statementId?: string; transDate?: string }) =>
    closedYearSet.size > 0 && closedYearSet.has(transactionYear(t, yearByStatement));
  const selectedYearClosed = selectedYear !== '' && closedYearSet.has(selectedYear);

  // Each fetch can read the device's saved copy (instant, may be stale) or the server's. Returns how many it found.
  const fetchTransactions = useCallback(async (fromCache = false) => {
    const snap = await (fromCache ? getDocsFromCache : getDocs)(collection(db, 'households', householdId, 'transactions'));
    const all = snap.docs
      .map((d) => ({ id: d.id, ...d.data() } as Transaction))
      .filter((t) => !isPayment(t))
      .sort((a, b) => b.transDate.localeCompare(a.transDate));
    setAllTransactions(all);
    return snap.size;
  }, [householdId]);

  const fetchStatements = useCallback(async (fromCache = false) => {
    const snap = await (fromCache ? getDocsFromCache : getDocs)(
      query(collection(db, 'households', householdId, 'statements'), orderBy('statementDate', 'desc'))
    );
    setStatements(
      snap.docs
        .map((d) => ({ id: d.id, ...d.data() } as StatementInfo))
        .filter((s) => s.periodStart && s.periodEnd)
    );
  }, [householdId]);

  const fetchCardProfiles = useCallback(async (fromCache = false) => {
    const snap = await (fromCache ? getDocsFromCache : getDocs)(collection(db, 'households', householdId, 'cardProfiles'));
    setCardProfiles(snap.docs.map((d) => ({ id: d.id, ...d.data() } as CardProfileInfo)));
  }, [householdId]);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      // Show the device's copy straight away (like the dashboard), then bring it up to date from the server
      try {
        const [count] = await Promise.all([fetchTransactions(true), fetchStatements(true), fetchCardProfiles(true)]);
        if (count > 0) setLoading(false);
      } catch { /* nothing saved on this device yet */ }
      try {
        await withTimeout(Promise.all([fetchTransactions(), fetchStatements(), fetchCardProfiles()]));
      } catch (err) {
        console.error('Failed to load transactions:', err);
      }
      setLoading(false);
    };
    load();
  }, [fetchTransactions, fetchStatements, fetchCardProfiles]);

  // Changed somewhere else (the review window): fetch again, keeping filters and search as they are
  useEffect(() => {
    if (reloadSignal) fetchTransactions().catch((err) => console.error('Failed to reload transactions:', err));
  }, [reloadSignal, fetchTransactions]);

  // Drop a statement filter that isn't part of the selected year
  useEffect(() => {
    if (loading || !filter.statement) return;
    if (!statements.some((s) => s.id === filter.statement)) {
      setFilter((f) => ({ ...f, statement: '' }));
    }
  }, [loading, statements, filter.statement]);

  const showCardFilter = cardProfiles.length > 1;

  // Tidy store names ("NO FRILLS #3121 HAMILTON ON" → "No Frills"); the statement's own line stays underneath
  const nameOf = useMemo(() => merchantNamer(allTransactions), [allTransactions]);

  // Downloads exactly what's in view, named after the statement or year
  const exportCsv = () => {
    const stmt = statements.find((x) => x.id === filter.statement);
    const label = stmt ? statementDropdownLabel(stmt, monthBasis) : selectedYear;
    downloadCsv(toCsv(transactions, (d) => nameOf(d, d)), csvFileName(label));
  };

  // Rows confirmed while looking at unconfirmed ones stay on screen until the filter changes,
  // so they don't vanish mid-review
  const [justConfirmed, setJustConfirmed] = useState<Set<string>>(() => new Set());
  const keepOnScreen = (ids: string[]) => setJustConfirmed((s) => new Set([...s, ...ids]));
  useEffect(() => { setJustConfirmed(new Set()); setSelected(new Set()); }, [filter]);

  // Search: store name, the statement's own line, category, cardholder or amount ("coffee", "12.50")
  const [search, setSearch] = useState('');
  // Rows ticked for a bulk confirm or category change
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  // Filter client-side to avoid composite index requirements
  useEffect(() => {
    let filtered = allTransactions;
    if (excludeReimbursed) {
      filtered = filtered.filter((t) => !t.reimbursed && !(t.isCredit && t.category !== 'Payment'));
    }
    if (filter.category) {
      filtered = filtered.filter((t) => transactionMatchesCategoryFilter(t.category, filter.category));
    }
    if (filter.cardholder) filtered = filtered.filter((t) => t.cardholder === filter.cardholder);
    if (filter.card) filtered = filtered.filter((t) => t.cardProfileId === filter.card);
    if (filter.confirmed === 'true') filtered = filtered.filter((t) => t.confirmed);
    if (filter.confirmed === 'false') filtered = filtered.filter((t) => !t.confirmed || justConfirmed.has(t.id));
    if (filter.statement) filtered = filtered.filter((t) => t.statementId === filter.statement);
    if (merchantFocus) filtered = filtered.filter((t) => merchantLines.has(t.description));
    if (dateFocus) filtered = filtered.filter((t) => t.transDate === dateFocus);
    if (search.trim()) filtered = filtered.filter((t) => matchesSearch(t, search, nameOf(t.description, t.description)));
    setTransactions(filtered);
  }, [allTransactions, filter, showCardFilter, excludeReimbursed, merchantFocus, merchantLines, dateFocus, justConfirmed, search, nameOf]);

  // Long lists draw ROWS_PER_PAGE rows, then "Show more"; any change to what's shown starts over
  const listKey = JSON.stringify([filter, search, merchantFocus?.name ?? '', dateFocus]);
  const [paging, setPaging] = useState({ key: listKey, rows: ROWS_PER_PAGE });
  const shownRows = paging.key === listKey ? paging.rows : ROWS_PER_PAGE;
  const showMore = () => setPaging({ key: listKey, rows: shownRows + ROWS_PER_PAGE });

  // Notes and tags: the purchase being edited, and the Tags window
  const [noteTargetId, setNoteTargetId] = useState<string | null>(null);
  const [showTags, setShowTags] = useState(false);
  const tagSuggestions = useMemo(() => knownTags(rawTransactions), [rawTransactions]);
  const saveNote = async (id: string, note: string, tags: string[]) => {
    await updateDoc(doc(db, 'households', householdId, 'transactions', id), {
      note: note || deleteField(),
      tags: tags.length ? tags : deleteField(),
    });
    setAllTransactions((all) => all.map((t) => (t.id === id ? { ...t, note: note || undefined, tags: tags.length ? tags : undefined } : t)));
    dialogs.notify('Note and tags saved');
  };

  const updateCategory = async (id: string, description: string, newCategory: string) => {
    const pattern = extractMerchantPattern(description);
    const txnRef = doc(db, 'households', householdId, 'transactions', id);
    const txn = allTransactions.find((t) => t.id === id);
    // A new category isn't a confirmation: that's its own step
    await updateDoc(txnRef, { category: newCategory });

    if (pattern) {
      await saveMerchantMapping(pattern, newCategory, txn?.cardProfileId);
      await applyMappingToUnconfirmed(pattern, newCategory);
    }

    fetchTransactions();
    onUpdate();
    dialogs.notify(`Moved to ${newCategory}`);
  };

  const [editingPartialPay, setEditingPartialPay] = useState<string | null>(null);
  const [partialPayInput, setPartialPayInput] = useState('');
  /** Phones: the purchase whose sheet is open */
  const [sheetId, setSheetId] = useState<string | null>(null);

  const removeTransaction = async (id: string) => {
    const txn = allTransactions.find((t) => t.id === id);
    const ok = await dialogs.confirm({
      title: 'Remove transaction',
      body: txn
        ? <>“{txn.description}” (<span className="money">{formatTxnAmount(txn.amount, txn.isCredit)}</span>) will be permanently removed.</>
        : 'This transaction will be permanently removed.',
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteDoc(doc(db, 'households', householdId, 'transactions', id));
      fetchTransactions();
      onUpdate();
      dialogs.notify('Purchase removed');
    } catch (err) {
      console.error('Delete transaction error:', err);
      dialogs.notify('Couldn’t remove that. Try again.');
    }
  };

  const updateStatus = async (id: string, description: string, status: StatusValue) => {
    const txnRef = doc(db, 'households', householdId, 'transactions', id);
    if (status === 'partial') {
      const txn = allTransactions.find((t) => t.id === id);
      setEditingPartialPay(id);
      setPartialPayInput(txn?.partialPayAmount?.toString() ?? '');
      return;
    }
    if (status !== 'unconfirmed') keepOnScreen([id]);
    if (status === 'awaiting') {
      const d = new Date();
      const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      await updateDoc(txnRef, { reimbursePending: true, pendingSince: today, confirmed: true, reimbursed: false, partialPayAmount: null });
    } else if (status === 'reimbursed') {
      await updateDoc(txnRef, { reimbursed: true, confirmed: true, partialPayAmount: null, reimbursePending: false });
    } else if (status === 'confirmed') {
      await updateDoc(txnRef, { confirmed: true, reimbursed: false, partialPayAmount: null, reimbursePending: false });
      const pattern = extractMerchantPattern(description);
      const txn = allTransactions.find((t) => t.id === id);
      if (pattern && txn) {
        await saveMerchantMapping(pattern, txn.category, txn.cardProfileId);
      }
    } else {
      await updateDoc(txnRef, { confirmed: false, reimbursed: false, partialPayAmount: null, reimbursePending: false });
    }
    fetchTransactions();
    onUpdate();
    dialogs.notify({ awaiting: 'Marked as owed back', reimbursed: 'Marked as reimbursed', confirmed: 'Confirmed', unconfirmed: 'Marked unconfirmed' }[status]);
  };

  const savePartialPay = async (id: string) => {
    const val = parseFloat(partialPayInput);
    const txn = allTransactions.find((t) => t.id === id);
    if (!txn || isNaN(val) || val <= 0 || val >= txn.amount) {
      setEditingPartialPay(null);
      return;
    }
    const txnRef = doc(db, 'households', householdId, 'transactions', id);
    await updateDoc(txnRef, { partialPayAmount: Math.round(val * 100) / 100, confirmed: true, reimbursed: false, reimbursePending: false });
    keepOnScreen([id]);
    setEditingPartialPay(null);
    fetchTransactions();
    onUpdate();
    dialogs.notify(`Partial pay of $${(Math.round(val * 100) / 100).toFixed(2)} saved`);
  };

  type StatusValue = 'confirmed' | 'unconfirmed' | 'reimbursed' | 'partial' | 'awaiting';

  const getStatusValue = (txn: Transaction): StatusValue => {
    if (txn.reimbursed) return 'reimbursed';
    if (txn.partialPayAmount != null && txn.partialPayAmount > 0) return 'partial';
    if (txn.reimbursePending) return 'awaiting';
    if (txn.confirmed) return 'confirmed';
    return 'unconfirmed';
  };

  const getStatusLabel = (txn: Transaction): string => {
    const status = getStatusValue(txn);
    if (status === 'partial') return `Partial $${txn.partialPayAmount!.toFixed(2)}`;
    if (status === 'reimbursed') return 'Reimbursed';
    if (status === 'awaiting') return 'Owed back';
    if (status === 'confirmed') return 'Confirmed';
    return 'Unconfirmed';
  };

  const selectedRows = transactions.filter((t) => selected.has(t.id) && !isLocked(t));
  const selectable = transactions.filter((t) => !isLocked(t));
  const canSelect = selectable.some((t) => !t.confirmed) || selectedRows.length > 0;
  const allSelected = selectable.length > 0 && selectable.every((t) => selected.has(t.id));
  const toggleRow = (id: string) => setSelected((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(selectable.map((t) => t.id)));
  const [bulkBusy, setBulkBusy] = useState(false);
  const dialogs = useDialogs();
  const claude = useClaudeAccess(householdId);
  // The demo doesn't save: a purchase's category, status and remove say so instead
  const demoSays = () => { if (DEMO_LOCK) dialogs.notify(DEMO_LOCK.saving); };
  /** Each store's rule, once per store */
  const saveRulesFor = async (rows: Transaction[], category?: string) => {
    const seen = new Set<string>();
    for (const t of rows) {
      const pattern = extractMerchantPattern(t.description);
      if (!pattern || seen.has(pattern)) continue;
      seen.add(pattern);
      await saveMerchantMapping(pattern, category ?? t.category, t.cardProfileId);
    }
  };
  const bulkUpdate = async (change: { confirmed: true } | { category: string }) => {
    const rows = selectedRows;
    if (rows.length === 0) return;
    setBulkBusy(true);
    try {
      await writeInBatches(db, rows, (batch, t) => batch.update(doc(db, 'households', householdId, 'transactions', t.id), change));
      await saveRulesFor(rows, 'category' in change ? change.category : undefined);
      if ('confirmed' in change) keepOnScreen(rows.map((t) => t.id));
      setSelected(new Set());
      fetchTransactions();
      onUpdate();
      const n = `${rows.length} purchase${rows.length === 1 ? '' : 's'}`;
      dialogs.notify('category' in change ? `${n} moved to ${change.category}` : `${n} confirmed`);
    } catch (err) {
      console.error('Bulk update failed:', err);
      dialogs.notify('Couldn’t save those changes. Try again.');
    } finally {
      setBulkBusy(false);
    }
  };

  const confirmAll = async () => {
    const q = query(
      collection(db, 'households', householdId, 'transactions'),
      where('confirmed', '==', false)
    );
    const snap = await getDocs(q);
    const open = snap.docs.filter((d) => !isLocked(d.data()));
    await writeInBatches(db, open, (batch, d) => batch.update(d.ref, { confirmed: true }));
    fetchTransactions();
    onUpdate();
    dialogs.notify(`${open.length} purchase${open.length === 1 ? '' : 's'} confirmed`);
  };

  const saveMerchantMapping = (pattern: string, category: string, cardProfileId?: string) =>
    saveMappingFor(householdId, pattern, category, cardProfileId);
  const applyMappingToUnconfirmed = (pattern: string, category: string) =>
    applyMappingFor(householdId, pattern, category, isLocked);

  const unconfirmedCount = transactions.filter((t) => !t.confirmed && !isLocked(t)).length;
  const totalAmount = transactions
    .filter((t) => !t.isCredit)
    .reduce((sum, t) => {
      if (excludeReimbursed && t.partialPayAmount != null && t.partialPayAmount > 0) return sum + t.partialPayAmount;
      return sum + t.amount;
    }, 0);
  const creditAmount = transactions
    .filter((t) => t.isCredit && t.category !== 'Payment')
    .reduce((sum, t) => sum + t.amount, 0);
  const reimbursedAmount = excludeReimbursed ? 0 : transactions
    .filter((t) => !t.isCredit && (t.reimbursed || (t.partialPayAmount != null && t.partialPayAmount > 0)))
    .reduce((sum, t) => {
      if (t.reimbursed) return sum + t.amount;
      return sum + (t.amount - t.partialPayAmount!);
    }, 0);
  const totalRefunds = creditAmount + reimbursedAmount;

  const matchesNonStatementFilters = (t: Transaction) => {
    if (filter.category && !transactionMatchesCategoryFilter(t.category, filter.category)) return false;
    if (filter.cardholder && t.cardholder !== filter.cardholder) return false;
    if (filter.card && t.cardProfileId !== filter.card) return false;
    if (filter.confirmed === 'true' && !t.confirmed) return false;
    if (filter.confirmed === 'false' && t.confirmed) return false;
    if (merchantFocus && !merchantLines.has(t.description)) return false;
    if (dateFocus && t.transDate !== dateFocus) return false;
    return true;
  };

  const currentStatementSpending = filter.statement
    ? allTransactions
        .filter((t) => t.statementId === filter.statement && matchesNonStatementFilters(t) && !t.isCredit)
        .reduce((sum, t) => sum + t.amount, 0)
    : totalAmount;

  const prevStatement = (() => {
    if (!filter.statement || statements.length < 2) return null;
    const currentStmt = statements.find((s) => s.id === filter.statement);
    if (!currentStmt) return null;
    // Only compare against statements from the same card
    const sameCardStatements = statements.filter((s) => s.cardProfileId === currentStmt.cardProfileId);
    const sameCardIdx = sameCardStatements.indexOf(currentStmt);
    if (sameCardIdx < 0 || sameCardIdx >= sameCardStatements.length - 1) return null;
    return sameCardStatements[sameCardIdx + 1];
  })();

  // A cycle still being added to from purchase alerts: more purchases can still arrive
  const liveStatement = filter.statement
    ? statements.find((s) => s.id === filter.statement && s.status === 'in-progress')
    : undefined;
  const live = liveStatement ? cycleProgress(liveStatement.periodStart, liveStatement.periodEnd) : null;
  const liveOpen = Boolean(live && !live.ended);

  const prevCharges = prevStatement
    ? allTransactions.filter((t) => t.statementId === prevStatement.id && matchesNonStatementFilters(t) && !t.isCredit)
    : [];
  const prevFullSpending = prevStatement ? prevCharges.reduce((sum, t) => sum + t.amount, 0) : null;
  // Mid-cycle, compare with the same number of days into the last cycle, not the whole of it
  const prevStatementSpending = (() => {
    if (!prevStatement) return null;
    if (!liveOpen || !live) return prevFullSpending;
    const cutoff = sameDayIn(prevStatement.periodStart, live.daysIn);
    return prevCharges.filter((t) => t.transDate <= cutoff).reduce((sum, t) => sum + t.amount, 0);
  })();

  const trendDelta = prevStatementSpending !== null ? currentStatementSpending - prevStatementSpending : 0;
  const trendPct = prevStatementSpending !== null && prevStatementSpending > 0
    ? (trendDelta / prevStatementSpending) * 100
    : 0;

  // Only worth a column when there's more than one person in view
  const showHolder = new Set(transactions.map((t) => t.cardholder).filter(Boolean)).size > 1;

  const chargeRows = transactions.filter((t) => !t.isCredit);
  const chargeCount = chargeRows.length;
  const avgCharge = chargeCount > 0 ? totalAmount / chargeCount : 0;

  const hasExtraFilters = Boolean(filter.category || filter.cardholder || filter.card || filter.confirmed);
  const hasAnyFilter = Boolean(filter.statement || hasExtraFilters);

  // The dashboard counts finished statements only; when this total also has a cycle still open it
  // says "so far", as the open statement's own figure does
  const openIds = new Set(statements.filter((s) => s.status === 'in-progress').map((s) => s.id));
  const includesOpen = !filter.statement && transactions.some((t) => openIds.has(t.statementId));
  const primaryLabel = filter.statement
    ? hasExtraFilters
      ? liveStatement ? 'In this view so far' : 'In this view'
      : liveStatement ? 'Spending so far' : 'Statement spending'
    : hasAnyFilter
      ? 'Filtered spending'
      : `${selectedYear ? `${selectedYear} spending` : 'Total spending'}${includesOpen ? ' so far' : ''}`;

  const primarySubtitleParts: string[] = [];
  if (filter.category) {
    primarySubtitleParts.push(
      PARENT_CATEGORY_NAMES.includes(filter.category) ? `${filter.category} (all)` : filter.category
    );
  }
  if (filter.card) {
    const cp = cardProfiles.find((p) => p.id === filter.card);
    if (cp) primarySubtitleParts.push(cp.cardLabel);
  }
  if (filter.cardholder) primarySubtitleParts.push(filter.cardholder.split(' ')[0] || filter.cardholder);
  if (filter.confirmed === 'true') primarySubtitleParts.push('Confirmed');
  if (filter.confirmed === 'false') primarySubtitleParts.push('Unconfirmed');
  if (!filter.statement) primarySubtitleParts.push('All months');
  if (live) primarySubtitleParts.push(live.ended ? 'statement has ended' : live.daysLeft === 0 ? 'last day' : `${live.daysLeft} day${live.daysLeft === 1 ? '' : 's'} left`);
  const primarySubtitle =
    primarySubtitleParts.length > 0 ? primarySubtitleParts.join(' · ') : undefined;

  const previousLabel = filter.statement ? (liveOpen ? 'Last statement, same point' : 'Previous statement') : 'Period compare';

  // No purchases at all yet: filters and totals would have nothing to work on, so just say where they come from
  if (!loading && allTransactions.length === 0) {
    return (
      <div className="transactions-page">
        {onBack && <BackButton label="Dashboard" onClick={onBack} className={phoneOnlyBack ? 'phone-only' : ''} />}
        <EmptyState
          Icon={Receipt}
          title="No purchases yet"
          action={cardProfiles.length
            ? (onOpenStatements && claude ? { label: 'Upload a statement', onClick: onOpenStatements } : undefined)
            : (onSetUpCard && claude ? { label: 'Set up a card', onClick: onSetUpCard } : undefined)}
        >
          {cardProfiles.length
            ? 'Purchases come from your statements. Upload one, and its purchases show up here.'
            : 'Purchases come from your card’s statements. Set up a card first, then upload a statement.'}
          {!claude && <> Reading them {CLAUDE_OFF.charAt(0).toLowerCase() + CLAUDE_OFF.slice(1)}</>}
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="transactions-page">
      <div className="txn-topbar">
        {onBack && <BackButton label="Dashboard" onClick={onBack} className={phoneOnlyBack ? 'phone-only' : ''} />}
        <ScopeBar
          excludeReimbursed={excludeReimbursed}
          onIncludeReimbursed={onIncludeReimbursed}
          years={availableYears}
          year={selectedYear}
          onYear={onYearChange}
          closedYears={closedYears}
          statements={statementOptions(
            statements.filter((s) => !filter.card || s.cardProfileId === filter.card),
            monthBasis,
            showCardFilter && !filter.card ? (id) => cardProfiles.find((p) => p.id === id)?.cardLabel : undefined,
          )}
          statement={filter.statement}
          // "To review" belongs to the statement it was opened from: a new statement shows everything
          onStatement={(value) => {
            setFilter({ ...filter, statement: value, confirmed: '' });
            onStatementChange?.(value);
          }}
          cards={cardProfiles.map((p) => ({ value: p.id, label: p.cardLabel }))}
          card={filter.card}
          onCard={(value) => {
            // Clear statement if it doesn't belong to the new card
            let newStatement = filter.statement;
            if (value && filter.statement) {
              const stmt = statements.find((s) => s.id === filter.statement);
              if (stmt && stmt.cardProfileId !== value) newStatement = '';
            }
            setFilter({ ...filter, card: value, statement: newStatement });
            onCardChange?.(value);
            if (newStatement !== filter.statement) onStatementChange?.(newStatement);
          }}
          people={peopleOptions(allTransactions.map((t) => t.cardholder))}
          person={filter.cardholder}
          onPerson={(value) => {
            setFilter({ ...filter, cardholder: value });
            onCardholderChange?.(value);
          }}
        />
      </div>
      <div className="transactions-toolbar">
        <div className="monthly-summary-compact">
          {(() => {
            // Only the figures that say something: no "Previous $0.00" or "Refunds $0.00" filler
            const showPrev = Boolean(filter.statement) && prevStatementSpending !== null && prevStatementSpending > 0;
            const showAvg = chargeCount > 1;
            const showRefunds = totalRefunds > 0;
            const cells = 1 + Number(showPrev) + Number(showAvg) + Number(showRefunds);
            return (
              <div className={`monthly-summary-grid monthly-summary-grid--4 txn-summary txn-summary--${cells}`}>
                <StatCard
                  label={primaryLabel}
                  value={fmtMoney(currentStatementSpending)}
                  detail={totalRefunds > 0
                    ? <>Net spend: <span className="money">{fmtMoney(currentStatementSpending - totalRefunds)}</span></>
                    : `${chargeCount === 1 ? '1 charge' : `${chargeCount} charges`}${primarySubtitle ? ` · ${primarySubtitle}` : ''}`}
                  detailColor={totalRefunds > 0 ? 'var(--green)' : undefined}
                />
                {showPrev && (
                  <StatCard
                    label={previousLabel}
                    value={fmtMoney(prevStatementSpending!)}
                    detailColor={trendPct !== undefined ? (trendPct <= 0 ? 'var(--green)' : 'var(--red)') : undefined}
                    detail={trendPct !== undefined && (
                      <>
                        {trendPct > 0 ? '+' : ''}{trendPct.toFixed(1)}% {liveOpen ? 'so far' : 'this statement'}
                        {liveOpen && prevFullSpending !== null && (
                          <span className="txn-summary-aside"> · <span className="money">{fmtMoney(prevFullSpending)}</span> by its end</span>
                        )}
                      </>
                    )}
                  />
                )}
                {showAvg && <StatCard label="Average charge" value={fmtMoney(avgCharge)} detail={`Across ${chargeCount} charges`} />}
                {showRefunds && <StatCard label="Refunds" value={fmtMoney(totalRefunds)} valueColor="var(--green)" detail="Cashback and reimbursements" />}
              </div>
            );
          })()}
        </div>
      </div>

      {!loading && selectedYearClosed && (
        <div className="year-locked-note" role="note">
          <Lock size={14} />
          <span>{selectedYear} is closed, so its transactions are read-only. Reopen it in Settings to make changes.</span>
        </div>
      )}

      <div className="txn-search-row">
      <div className="txn-search">
        <Search size={15} aria-hidden="true" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search store, category, tag or amount"
          aria-label="Search transactions"
        />
        {search && (
          <button type="button" className="txn-search-clear" onClick={() => setSearch('')} aria-label="Clear search">
            <X size={14} />
          </button>
        )}
      </div>
        <FilterSelect
          className="filter-pill txn-category-pick"
          ariaLabel="Category"
          value={filter.category}
          onChange={(value) => setFilter({ ...filter, category: value })}
          options={[
            { value: '', label: 'All categories' },
            ...[
              ...PARENT_CATEGORY_NAMES.map((p) => ({ value: p, label: `${p} (all)` })),
              ...allCategories().filter((c) => !PARENT_CATEGORY_NAMES.includes(c)).map((c) => ({ value: c, label: c })),
            ].sort((a, b) => a.label.localeCompare(b.label)),
          ]}
        />
        {onAdd && !selectedYearClosed && (
          <button type="button" className="btn txn-add" onClick={onAdd} aria-label="Add purchases" title="Add purchases the statement doesn't have yet">
            <Plus size={15} aria-hidden="true" />
            <span>Add</span>
          </button>
        )}
        {tagSuggestions.length > 0 && (
          <button type="button" className="btn txn-export" onClick={() => setShowTags(true)} aria-label="Tags: what each tag cost" title="What each tag cost">
            <Tag size={15} aria-hidden="true" />
            <span>Tags</span>
          </button>
        )}
        <button
          type="button"
          className="btn txn-export"
          disabled={transactions.length === 0}
          onClick={exportCsv}
          aria-label="Export what's shown as a spreadsheet"
          title="Download what's shown as a spreadsheet file"
        >
          <Download size={15} aria-hidden="true" />
          <span>Export</span>
        </button>
      </div>

      {/* What the list is narrowed to, beyond the bar above: each one removable */}
      {(merchantFocus || dateFocus || filter.category || filter.confirmed === 'false') && (
        <div className="txn-focus" aria-label="Filtered to">
          <span className="txn-focus-label">Showing</span>
          {filter.category && (
            <button type="button" className="txn-focus-chip" onClick={() => setFilter({ ...filter, category: '' })} aria-label={`Stop filtering by ${filter.category}`}>
              {PARENT_CATEGORY_NAMES.includes(filter.category) ? `${filter.category} (all)` : filter.category}<span aria-hidden="true">×</span>
            </button>
          )}
          {merchantFocus && (
            <button type="button" className="txn-focus-chip" onClick={() => setMerchantFocus(null)} aria-label={`Stop filtering by ${merchantFocus.name}`}>
              {merchantFocus.name}<span aria-hidden="true">×</span>
            </button>
          )}
          {dateFocus && (
            <button type="button" className="txn-focus-chip" onClick={() => setDateFocus('')} aria-label={`Stop filtering by ${formatTxnDisplayDate(dateFocus)}`}>
              {formatTxnDisplayDate(dateFocus)}<span aria-hidden="true">×</span>
            </button>
          )}
          {filter.confirmed === 'false' && (
            <button type="button" className="txn-focus-chip" onClick={() => setFilter({ ...filter, confirmed: '' })} aria-label="Show confirmed purchases too">
              Unconfirmed only<span aria-hidden="true">×</span>
            </button>
          )}
          {[merchantFocus, dateFocus, filter.category, filter.confirmed === 'false'].filter(Boolean).length > 1 && (
            <button
              type="button"
              className="txn-focus-clear"
              onClick={() => { setMerchantFocus(null); setDateFocus(''); setFilter({ ...filter, category: '', confirmed: '' }); }}
            >
              Clear all
            </button>
          )}
        </div>
      )}

      {/* Only for one statement: across all of them the count is noise */}
      {!loading && ((filter.statement && (liveStatement || unconfirmedCount > 0)) || filter.confirmed === 'false') && (
        <div className="txn-status-bar" role="region" aria-label="Statement status">
          {liveStatement && live && (
            <div className={`txn-status-live${live.ended ? ' txn-status-live--ended' : ''}`}>
              <span className="live-cycle-dot" aria-hidden="true" />
              <span>
                <strong>{live.ended ? `Ended ${shortDay(liveStatement.periodEnd)}` : `Open until ${shortDay(liveStatement.periodEnd)}`}</strong>
                <span className="txn-status-muted">
                  {live.ended
                    ? ' · Close it from the Dashboard, or upload the statement to check it.'
                    : ' · New purchases are still being added. Not in your totals until it’s closed.'}
                </span>
              </span>
            </div>
          )}
          {(unconfirmedCount > 0 || filter.confirmed === 'false') && (
            <div className="txn-status-review">
              <span className="txn-status-count">
                {unconfirmedCount > 0
                  ? <><strong>{unconfirmedCount}</strong> unconfirmed</>
                  : 'All confirmed'}
              </span>
              {unconfirmedCount > 0 && onReview && (
                <button type="button" className="btn btn-sm btn-save" onClick={() => onReview(filter.statement || undefined)}>
                  Review one by one
                </button>
              )}
              {unconfirmedCount > 0 && (
                <button type="button" className="btn btn-sm" onClick={confirmAll}>
                  Confirm all
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Across every statement: just a way in to the review (the tab shows the count) */}
      {!loading && onReview && !filter.statement && filter.confirmed !== 'false' && (toReviewCount ?? unconfirmedCount) > 0 && (
        <div className="txn-review-row">
          <span><strong>{toReviewCount ?? unconfirmedCount}</strong> {(toReviewCount ?? unconfirmedCount) === 1 ? 'purchase' : 'purchases'} to review</span>
          <button type="button" className="btn btn-sm btn-save" onClick={() => onReview()}>Review</button>
        </div>
      )}

      {loading ? (
        slowLoading && <div className="table-wrapper">
          <div className="table-skeleton">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => (
              <div key={i} className="table-skeleton-row">
                <div className="skeleton-line" style={{ width: '24px', height: '14px' }} />
                <div className="skeleton-line" style={{ width: '80px', height: '14px' }} />
                <div className="skeleton-line" style={{ flex: 1, height: '14px' }} />
                <div className="skeleton-line" style={{ width: '60px', height: '14px' }} />
                <div className="skeleton-line" style={{ width: '60px', height: '14px' }} />
                <div className="skeleton-line" style={{ width: '100px', height: '22px', borderRadius: '12px' }} />
                <div className="skeleton-line" style={{ width: '70px', height: '22px', borderRadius: '12px' }} />
              </div>
            ))}
          </div>
        </div>
      ) : (
      <div className="table-wrapper">
        <table className="data-table txn-table">
          <thead>
            <tr>
              {canSelect && (
                <th className="txn-select-col">
                  <input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Select all" />
                </th>
              )}
              <th className="txn-index-col">#</th>
              <th>Date</th>
              <th>Description</th>
              {showHolder && <th>Cardholder</th>}
              <th className="amount-col">Amount</th>
              <th>Category</th>
              <th className="txn-notes-col">Tags</th>
              <th>Status</th>
              <th className="txn-delete-col"></th>
            </tr>
          </thead>
          <tbody>
            {transactions.slice(0, shownRows).map((txn, index, shown) => {
              const locked = isLocked(txn);
              // Phones: a sticky heading over each day's purchases (desktop has the Date column)
              const newDay = index === 0 || shown[index - 1].transDate !== txn.transDate;
              return (
              <Fragment key={txn.id}>
              {newDay && (
                <tr className="txn-day-row">
                  <th colSpan={12} scope="colgroup">{formatDayHeading(txn.transDate)}</th>
                </tr>
              )}
              <tr className={`${txn.isCredit ? 'credit-row' : ''}${locked ? ' locked-row' : ''}${selected.has(txn.id) ? ' is-selected' : ''}`}>
                {canSelect && (
                  <td className="txn-select-cell">
                    {!locked && (
                      <input type="checkbox" checked={selected.has(txn.id)} onChange={() => toggleRow(txn.id)} aria-label={`Select ${nameOf(txn.description, txn.description)}`} />
                    )}
                  </td>
                )}
                <td className="txn-index-cell">
                  {index + 1}
                  {/* Phones: the whole row opens the purchase sheet */}
                  <button type="button" className="txn-open" onClick={() => setSheetId(txn.id)} aria-label={`${nameOf(txn.description, txn.description)}, ${formatTxnAmount(txn.amount, txn.isCredit)}: details`} />
                </td>
                <td className="date-cell">{formatTxnDisplayDate(txn.transDate)}</td>
                <td className="desc-cell" title={txn.description}>
                  {(() => {
                    const name = nameOf(txn.description, txn.description);
                    return name === txn.description ? name : (
                      <>
                        <span className="desc-name">{name}</span>
                        <span className="desc-raw">{txn.description}</span>
                      </>
                    );
                  })()}
                  {txn.note && <span className="desc-note">{txn.note}</span>}
                </td>
                {showHolder && <td className="txn-holder-cell">{txn.cardholder.split(' ')[0]}</td>}
                <td className="txn-mobile-meta">
                  {/* The day is in the heading above */}
                  {[showHolder ? txn.cardholder.split(' ')[0] : '', txn.category].filter(Boolean).join(' · ')}
                </td>
                <td className={`amount-cell ${txn.isCredit || txn.reimbursed ? 'credit' : 'charge'}`}>
                  {txn.partialPayAmount != null && txn.partialPayAmount > 0 ? (
                    excludeReimbursed ? (
                      formatTxnAmount(txn.partialPayAmount, false)
                    ) : (
                      <span className="partial-pay-amount">
                        <span className="partial-pay-original">{formatTxnAmount(txn.amount, false)}</span>
                        <span className="partial-pay-actual">{formatTxnAmount(txn.partialPayAmount, false)}</span>
                      </span>
                    )
                  ) : (
                    formatTxnAmount(txn.amount, txn.isCredit)
                  )}
                </td>
                <td className="txn-cat-cell">
                  <span className="category-cell-wrapper">
                    <span className={`category-badge clickable-badge cat-${txn.category.toLowerCase().replace(/[^a-z]/g, '-')}`}>
                      {txn.category}
                    </span>
                    {!locked && DEMO_LOCK && <button type="button" className="category-overlay-select" aria-label={`Category: ${txn.category}. ${DEMO_LOCK.saving}`} onClick={demoSays} />}
                    {!locked && !DEMO_LOCK && <select
                      className="category-overlay-select"
                      value=""
                      onChange={(e) => {
                        const newVal = e.target.value;
                        if (newVal && newVal !== txn.category) {
                          updateCategory(txn.id, txn.description, newVal);
                        }
                      }}
                    >
                      <option value="" disabled>Change category...</option>
                      {allCategories().sort((a, b) => a.localeCompare(b)).map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>}
                  </span>
                </td>
                <td className="txn-notes-cell">
                  {(() => {
                    const chips = txn.tags?.map((t) => <span key={t} className="txn-tag">{t}</span>);
                    if (locked) return chips?.length ? <span className="txn-tags">{chips}</span> : null;
                    // The tags themselves open the editor; an empty cell offers "Add" on hover
                    const name = nameOf(txn.description, txn.description);
                    return (
                      <button
                        type="button"
                        className={`txn-tags txn-tags-edit${chips?.length ? '' : ' txn-tags-edit--empty'}`}
                        onClick={() => setNoteTargetId(txn.id)}
                        aria-label={chips?.length ? `Tags: ${txn.tags!.join(', ')}. Edit tags and note for ${name}` : `Add a tag or note to ${name}`}
                      >
                        {chips?.length ? chips : <><Tag size={13} aria-hidden="true" /><span>Add</span></>}
                      </button>
                    );
                  })()}
                </td>
                <td className={`txn-status-cell txn-status-cell--${getStatusValue(txn)}`}>
                  {(() => {
                    const status = getStatusValue(txn);
                    // Unconfirmed: the badge's own ✓ confirms; the rest of the badge opens the status menu
                    const quick = !locked && !DEMO_LOCK && status === 'unconfirmed';
                    return (
                      <span className={`status-group${quick ? ' status-group--split' : ''}`}>
                        <span className="status-cell-wrapper">
                          <span className={`status-badge ${status}-badge`}>
                            {status === 'partial'
                              ? <>Partial <span className="money">${txn.partialPayAmount!.toFixed(2)}</span></>
                              : getStatusLabel(txn)}
                          </span>
                          {!locked && DEMO_LOCK && <button type="button" className="status-overlay-select" aria-label={`Status: ${getStatusLabel(txn)}. ${DEMO_LOCK.saving}`} onClick={demoSays} />}
                          {!locked && !DEMO_LOCK && <select
                            className="status-overlay-select"
                            value=""
                            aria-label={`Status of ${nameOf(txn.description, txn.description)}: ${getStatusLabel(txn)}`}
                            onChange={(e) => {
                              const newStatus = e.target.value as StatusValue;
                              if (newStatus) updateStatus(txn.id, txn.description, newStatus);
                            }}
                          >
                            <option value="" disabled>Change status...</option>
                            <option value="confirmed">Confirmed</option>
                            <option value="unconfirmed">Unconfirmed</option>
                            <option value="awaiting">Expecting money back</option>
                            <option value="reimbursed">Reimbursed</option>
                            <option value="partial">Partial pay...</option>
                          </select>}
                        </span>
                        {quick && (
                          <button
                            type="button"
                            className="status-confirm"
                            title="Confirm"
                            aria-label={`Confirm ${nameOf(txn.description, txn.description)}`}
                            onClick={() => updateStatus(txn.id, txn.description, 'confirmed')}
                          >
                            <Check size={13} strokeWidth={2.25} />
                          </button>
                        )}
                      </span>
                    );
                  })()}
                </td>
                <td className="txn-delete-cell">
                  {locked ? (
                    <span className="txn-locked-icon" title="Closed year (read-only)"><Lock size={13} /></span>
                  ) : DEMO_LOCK ? (
                    <button type="button" className="txn-locked-icon txn-locked-btn" title={DEMO_LOCK.saving} aria-label={`Remove ${nameOf(txn.description, txn.description)}. ${DEMO_LOCK.saving}`} onClick={demoSays}><Lock size={13} /></button>
                  ) : (
                  <button
                    type="button"
                    className="btn-icon-delete"
                    title="Remove transaction"
                    aria-label={`Remove ${nameOf(txn.description, txn.description)}`}
                    onClick={() => void removeTransaction(txn.id)}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                      <path d="M10 11v6" />
                      <path d="M14 11v6" />
                      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                    </svg>
                  </button>
                  )}
                </td>
              </tr>
              </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      )}

      {!loading && transactions.length > ROWS_PER_PAGE && (
        <div className="txn-more">
          <span className="txn-more-count">Showing {Math.min(shownRows, transactions.length)} of {transactions.length}</span>
          {shownRows < transactions.length && (
            <button type="button" className="btn btn-sm" onClick={showMore}>
              Show {Math.min(ROWS_PER_PAGE, transactions.length - shownRows)} more
            </button>
          )}
          <button type="button" className="btn btn-sm txn-more-top" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
            Back to top
          </button>
        </div>
      )}

      {selectedRows.length > 0 && (
        <div className="txn-bulk-bar" role="region" aria-label="Selected transactions">
          <span className="txn-bulk-count"><strong>{selectedRows.length}</strong> selected</span>
          <DemoLockField><select
            className="filter-pill txn-bulk-category is-placeholder"
            value=""
            disabled={bulkBusy}
            aria-label="Set category for selected"
            onChange={(e) => { if (e.target.value) bulkUpdate({ category: e.target.value }); }}
          >
            <option value="" disabled>Set category…</option>
            {allCategories().sort((a, b) => a.localeCompare(b)).map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select></DemoLockField>
          <DemoLock><button type="button" className="btn btn-sm btn-save" disabled={bulkBusy} onClick={() => bulkUpdate({ confirmed: true })}>
            {bulkBusy ? 'Saving…' : 'Confirm'}
          </button></DemoLock>
          <button type="button" className="btn btn-sm txn-bulk-clear" disabled={bulkBusy} onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}
      {!loading && transactions.length === 0 && (
        <p className="empty-state">
          {allTransactions.length === 0
            ? 'No transactions found. Upload a statement to get started.'
            : 'No transactions match the current filters.'}
        </p>
      )}
      {(() => {
        const txn = editingPartialPay ? allTransactions.find((t) => t.id === editingPartialPay) : null;
        return (
          <Modal
            open={!!editingPartialPay}
            onClose={() => setEditingPartialPay(null)}
            title="Partial pay"
            description={txn ? <>{txn.description} — <span className="money">{fmtMoney(txn.amount)}</span></> : ''}
          >
            <ModalBodyPanel>
              <label className="partial-pay-field">
                <span className="partial-pay-field-label">Amount you paid</span>
                <input
                  type="number"
                  className="partial-pay-input money"
                  value={partialPayInput}
                  onChange={(e) => setPartialPayInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') { e.preventDefault(); savePartialPay(editingPartialPay!); }
                  }}
                  autoFocus
                  min={0}
                  max={txn?.amount}
                  step={0.01}
                  placeholder="0.00"
                />
              </label>
              {txn && partialPayInput && !isNaN(parseFloat(partialPayInput)) && parseFloat(partialPayInput) > 0 && parseFloat(partialPayInput) < txn.amount && (
                <p className="partial-pay-summary">
                  <span className="money">{fmtMoney(txn.amount - parseFloat(partialPayInput))}</span> will count as reimbursed
                </p>
              )}
            </ModalBodyPanel>
            <div className="edit-card-panel-actions">
              <button className="btn" onClick={() => setEditingPartialPay(null)}>Cancel</button>
              <DemoLock><button className="btn btn-save" onClick={() => savePartialPay(editingPartialPay!)}>Save</button></DemoLock>
            </div>
          </Modal>
        );
      })()}
      {(() => {
        const txn = noteTargetId ? allTransactions.find((t) => t.id === noteTargetId) : null;
        return txn ? (
          <TxnNoteEditor
            key={txn.id}
            open
            title={nameOf(txn.description, txn.description)}
            amount={txn.amount}
            note={txn.note}
            tags={txn.tags}
            suggestions={tagSuggestions}
            onSave={(note, tags) => saveNote(txn.id, note, tags)}
            onClose={() => setNoteTargetId(null)}
          />
        ) : null;
      })()}
      {(() => {
        const txn = sheetId ? allTransactions.find((t) => t.id === sheetId) : null;
        if (!txn) return null;
        const status = getStatusValue(txn);
        const card = cardProfiles.find((c) => c.id === txn.cardProfileId)?.cardLabel;
        const name = nameOf(txn.description, txn.description);
        return (
          <PurchaseSheet
            open
            onClose={() => setSheetId(null)}
            name={name}
            raw={txn.description}
            amount={formatTxnAmount(txn.amount, txn.isCredit)}
            meta={[formatTxnDisplayDate(txn.transDate), txn.cardholder.split(' ')[0], card].filter(Boolean).join(' · ')}
            category={txn.category}
            status={status}
            statusDetail={status === 'partial' ? `You paid $${txn.partialPayAmount!.toFixed(2)}` : undefined}
            note={txn.note}
            tags={txn.tags}
            locked={isLocked(txn)}
            onCategory={(c) => { if (c !== txn.category) void updateCategory(txn.id, txn.description, c); }}
            onStatus={(st) => {
              if (st === 'partial') setSheetId(null);
              if (st !== status || st === 'partial') void updateStatus(txn.id, txn.description, st);
            }}
            onNote={() => { setSheetId(null); setNoteTargetId(txn.id); }}
            onRemove={() => { setSheetId(null); void removeTransaction(txn.id); }}
          />
        );
      })()}
      <TagTotalsWindow open={showTags} txns={allTransactions} onPick={(t) => setSearch(`#${t}`)} onClose={() => setShowTags(false)} />
    </div>
  );
}

