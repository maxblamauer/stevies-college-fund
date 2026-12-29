import { useCallback, useEffect, useMemo, useState } from 'react';
import { asMonthBasis, type MonthBasis } from '../lib/spendingMonth';
import { CategoriesSettings } from './CategoriesSettings';
import type { CustomCategory } from '../types';
import { allCategories, categoriesVersion } from '../lib/categoryGroups';
import { collection, getDoc, getDocs, deleteDoc, doc, orderBy, query, addDoc, updateDoc, deleteField, writeBatch, where, Timestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase';
import { useDropzone } from 'react-dropzone';
import { parseStatement, extractText } from '../lib/parser';
import { extractMerchantPattern } from '../lib/categorize';
import { buildExpenseHistory, expenseAmounts, nextMonth, thisMonth } from '../lib/fixedExpenses';
import { MonthInput } from './ui/MonthInput';
import { FilterSelect } from './ui/FilterSelect';
import { Modal, ModalBodyPanel } from './ui/Modal';
import type { BudgetGoal, CardProfile, FixedExpense, IncomeSource } from '../types';
import { ThemeSettings } from './ThemeSettings';
import alertScriptTemplate from '../../scripts/gmail-alerts.gs?raw';
import { CreditCard, House, Tags, Wallet } from 'lucide-react';

/** Settings is split into four groups; the open one is kept in the address (#settings/cards) so it can be linked to */
export type SettingsGroup = 'cards' | 'plan' | 'categories' | 'household';
const SETTINGS_GROUPS: { id: SettingsGroup; label: string; Icon: typeof CreditCard }[] = [
  { id: 'cards', label: 'Cards', Icon: CreditCard },
  { id: 'plan', label: 'Money plan', Icon: Wallet },
  { id: 'categories', label: 'Categories', Icon: Tags },
  { id: 'household', label: 'Household', Icon: House },
];
function groupFromHash(): SettingsGroup {
  const id = window.location.hash.replace(/^#settings\/?/, '');
  return SETTINGS_GROUPS.some((g) => g.id === id) ? (id as SettingsGroup) : 'cards';
}

/** Where the Gmail script sends BMO alerts (functions/src/index.ts › ingestAlert) */
const ALERT_ENDPOINT = 'https://us-central1-spending-tracker-f1ea5.cloudfunctions.net/ingestAlert';

interface AlertStatus { connectedAt?: Timestamp; lastReceivedAt?: Timestamp; endingsSeen?: string[]; off?: boolean }

function whenText(t?: Timestamp): string {
  if (!t) return '';
  return t.toDate().toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

interface Mapping {
  id: string;
  merchantPattern: string;
  category: string;
  cardProfileId?: string;
}

interface Props {
  householdId: string;
  blurAmounts: boolean;
  onBlurAmountsChange: (value: boolean) => void;
  excludeReimbursed: boolean;
  onExcludeReimbursedChange: (value: boolean) => void;
  availableYears: string[];
  /** '' = all years */
  selectedYear: string;
  onYearChange: (year: string) => void;
  closedYears: string[];
  onYearClosedChange: (year: string, closed: boolean) => Promise<void>;
  monthBasis: MonthBasis;
  onMonthBasisChange: (basis: MonthBasis) => Promise<void>;
  summaryEmail: boolean;
  onSummaryEmailChange: (on: boolean) => Promise<void>;
  householdName: string;
  inviteCode: string;
  customCategories: CustomCategory[];
  onCustomCategoriesChange: (next: CustomCategory[]) => void;
  /** Unused: mode now lives in Settings › Theme (ThemeSettings reads it from ThemeContext). */
  theme?: 'light' | 'dark';
  onThemeChange?: (theme: 'light' | 'dark') => void;
  onLogout: () => void;
  onDeleteAccount: () => void;
  userName: string;
}

interface GenerateResult {
  profile: {
    bankName: string;
    cardholders: string[];
    cardholderPatterns: string[];
    hasSections: boolean;
    useTwoDateFormat: boolean;
    creditIndicator: string;
    totalsLabels?: { purchases: string; credits: string };
  };
  mappings: Array<{ merchantPattern: string; category: string }>;
}

type AddCardStep = 'idle' | 'label' | 'upload' | 'processing' | 'done';

/** 'YYYY-MM' as 'Mar 2026' */
function monthName(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-CA', { month: 'short', year: 'numeric' });
}

/** 'Aug to Oct 2026', 'Dec 2025 to Mar 2026', or 'Aug 2026' for one month */
function monthRange(from: string, to: string): string {
  if (from === to) return monthName(to);
  const short = (k: string) => new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, 1).toLocaleDateString('en-CA', { month: 'short' });
  return from.slice(0, 4) === to.slice(0, 4) ? `${short(from)} to ${monthName(to)}` : `${monthName(from)} to ${monthName(to)}`;
}

/** What went wrong with a test summary, in words: the server's own message, or a plain one for its codes. */
function summaryErrorText(err: unknown): string {
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
  const message = err instanceof Error ? err.message : '';
  switch (code) {
    case 'functions/failed-precondition':
    case 'functions/permission-denied':
    case 'functions/unavailable':
      // These come with a message written for people (see functions/src/index.ts)
      return message || 'That didn’t work. Try again later.';
    case 'functions/unauthenticated':
      return 'Sign out and back in, then try again.';
    case 'functions/deadline-exceeded':
      return 'That took too long. Try again in a minute.';
    default:
      return 'Something went wrong sending it. Try again in a minute.';
  }
}

export function MappingsManager({ householdId, blurAmounts, onBlurAmountsChange, excludeReimbursed, onExcludeReimbursedChange, availableYears, selectedYear, onYearChange, closedYears, onYearClosedChange, monthBasis, onMonthBasisChange, summaryEmail, onSummaryEmailChange, householdName, inviteCode, customCategories, onCustomCategoriesChange, onLogout, onDeleteAccount, userName }: Props) {
  const [group, setGroup] = useState<SettingsGroup>(groupFromHash);
  const openGroup = (g: SettingsGroup) => {
    setGroup(g);
    window.history.replaceState(null, '', `#settings/${g}`);
    window.scrollTo({ top: 0 });
  };
  // Keep the address in step while Settings is open; leaving Settings clears it
  useEffect(() => {
    window.history.replaceState(null, '', `#settings/${groupFromHash()}`);
    return () => window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, []);
  const [summaryTest, setSummaryTest] = useState<{ state: 'idle' | 'sending' | 'sent' | 'error'; message?: string }>({ state: 'idle' });
  const [summaryPreview, setSummaryPreview] = useState<{ open: boolean; data?: { subject: string; html: string }; error?: string }>({ open: false });
  const openSummaryPreview = async () => {
    setSummaryTest({ state: 'idle' });
    setSummaryPreview({ open: true });
    try {
      const call = httpsCallable<void, { subject: string; html: string }>(functions, 'summaryPreview');
      const { data } = await call();
      setSummaryPreview((p) => (p.open ? { open: true, data } : p));
    } catch (err) {
      setSummaryPreview((p) => (p.open ? { open: true, error: summaryErrorText(err) } : p));
    }
  };
  const closeSummaryPreview = () => setSummaryPreview({ open: false });
  const sendTestSummary = async () => {
    setSummaryTest({ state: 'sending' });
    try {
      const call = httpsCallable<void, { month: string; email: string }>(functions, 'sendSummaryTest');
      const { data } = await call();
      setSummaryTest({ state: 'sent', message: `Sent to ${data.email}. It can take a minute to arrive.` });
    } catch (err) {
      setSummaryTest({ state: 'error', message: summaryErrorText(err) });
    }
  };
  // Automatic purchases: BMO alert emails, sent by a script in Gmail
  const [alertStatus, setAlertStatus] = useState<AlertStatus | null>(null);
  const [alertSetup, setAlertSetup] = useState<{ open: boolean; making?: boolean; script?: string; error?: string; copied?: boolean }>({ open: false });
  const [alertBusy, setAlertBusy] = useState(false);
  const [cycleReminder, setCycleReminder] = useState(true);
  const saveCycleReminder = async (on: boolean) => {
    setCycleReminder(on);
    try {
      await updateDoc(doc(db, 'households', householdId), { cycleReminder: on });
    } catch (err) {
      console.error('Failed to save cycle reminder setting:', err);
      setCycleReminder(!on);
      alert('Could not save that setting. Please try again.');
    }
  };
  const loadAlertStatus = useCallback(async () => {
    try {
      const snap = await getDoc(doc(db, 'households', householdId));
      setAlertStatus((snap.get('alerts') as AlertStatus | undefined) ?? null);
      setCycleReminder(snap.get('cycleReminder') !== false);
    } catch (err) {
      console.error('Failed to load automatic purchases status:', err);
    }
  }, [householdId]);
  useEffect(() => { loadAlertStatus(); }, [loadAlertStatus]);
  // Opening the window only shows the steps; a new key (which stops any old script) is made on request
  const openAlertSetup = () => setAlertSetup({ open: true });
  const makeAlertScript = async () => {
    setAlertSetup({ open: true, making: true });
    try {
      const call = httpsCallable<void, { key: string }>(functions, 'createAlertConnection');
      const { data } = await call();
      const script = alertScriptTemplate.replace('__ENDPOINT__', ALERT_ENDPOINT).replace('__KEY__', data.key);
      setAlertSetup((a) => (a.open ? { open: true, script } : a));
      loadAlertStatus();
    } catch (err) {
      setAlertSetup((a) => (a.open ? { open: true, error: summaryErrorText(err) } : a));
    }
  };
  const copyAlertScript = async () => {
    if (!alertSetup.script) return;
    try {
      await navigator.clipboard.writeText(alertSetup.script);
      setAlertSetup((a) => ({ ...a, copied: true }));
    } catch {
      setAlertSetup((a) => ({ ...a, error: 'Couldn’t copy. Select the script and copy it yourself.' }));
    }
  };
  const disconnectAlerts = async () => {
    if (!confirm('Stop adding purchases from BMO alerts? Purchases already added stay until your statement replaces them. You can also delete the script in Google Apps Script.')) return;
    setAlertBusy(true);
    try {
      await httpsCallable(functions, 'removeAlertConnection')();
      await loadAlertStatus();
    } catch (err) {
      alert(summaryErrorText(err));
    } finally {
      setAlertBusy(false);
    }
  };
  const setAlertsOn = async (on: boolean) => {
    setAlertStatus((a) => ({ ...a, off: !on }));
    try {
      await updateDoc(doc(db, 'households', householdId), { 'alerts.off': !on });
    } catch (err) {
      console.error('Failed to save automatic purchases setting:', err);
      setAlertStatus((a) => ({ ...a, off: on }));
      alert('Could not save that setting. Please try again.');
    }
  };
  /** Whose card an alert's last four digits are: saved on that card, and filled in on purchases already added */
  const assignCardEnding = async (ending: string, value: string) => {
    const [profileId, ...rest] = value.split('|');
    const name = rest.join('|');
    const batch = writeBatch(db);
    for (const p of cardProfiles) {
      const ref = doc(db, 'households', householdId, 'cardProfiles', p.id);
      if (p.id === profileId) batch.update(ref, { [`alertEndings.${ending}`]: name });
      else if (p.alertEndings && ending in p.alertEndings) batch.update(ref, { [`alertEndings.${ending}`]: deleteField() });
    }
    if (profileId) {
      const txns = await getDocs(query(collection(db, 'households', householdId, 'transactions'), where('cardEnding', '==', ending)));
      for (const t of txns.docs) {
        if (t.get('source') === 'alert' && t.get('cardProfileId') === profileId) batch.update(t.ref, { cardholder: name });
      }
    }
    try {
      await batch.commit();
      await fetchCardProfiles();
    } catch (err) {
      console.error('Failed to save card ending:', err);
      alert('Could not save that. Please try again.');
    }
  };
  const [mappings, setMappings] = useState<Mapping[]>([]);
  const [cardProfiles, setCardProfiles] = useState<(CardProfile & { id: string })[]>([]);
  const [addCardStep, setAddCardStep] = useState<AddCardStep>('idle');
  const [newCardLabel, setNewCardLabel] = useState('');
  const [addCardError, setAddCardError] = useState('');
  const [addCardResult, setAddCardResult] = useState('');

  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [editCardLabel, setEditCardLabel] = useState('');
  const [editBankName, setEditBankName] = useState('');
  const [editCardholders, setEditCardholders] = useState('');
  const [editCardholderPatterns, setEditCardholderPatterns] = useState('');
  const [editHasSections, setEditHasSections] = useState(false);
  const [editCardError, setEditCardError] = useState('');

  const [editingMappingId, setEditingMappingId] = useState<string | null>(null);
  const [editMappingPattern, setEditMappingPattern] = useState('');
  const [editMappingCategory, setEditMappingCategory] = useState('');
  const [editMappingError, setEditMappingError] = useState('');

  const [fixedExpenses, setFixedExpenses] = useState<(FixedExpense & { id: string })[]>([]);
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);
  const [expenseLabel, setExpenseLabel] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseCategory, setExpenseCategory] = useState('Utilities');
  // The month the current amount started ('YYYY-MM'). Earlier amounts each start at their own month.
  const [expenseStartDate, setExpenseStartDate] = useState('');
  const [expensePaidOff, setExpensePaidOff] = useState(false);
  const [expenseLastMonth, setExpenseLastMonth] = useState('');
  // The amount as saved. Typing a different one asks whether it changed from a month on, or was wrong all along.
  const [expenseSavedAmount, setExpenseSavedAmount] = useState<number | null>(null);
  const [expenseChangeKind, setExpenseChangeKind] = useState<'from' | 'fix'>('from');
  const [expenseChangeFrom, setExpenseChangeFrom] = useState('');
  const [expenseError, setExpenseError] = useState('');
  const [expenseEarlier, setExpenseEarlier] = useState<{ amount: string; from: string }[]>([]);
  const [addingExpense, setAddingExpense] = useState(false);

  const [incomeSources, setIncomeSources] = useState<(IncomeSource & { id: string })[]>([]);
  const [editingIncomeId, setEditingIncomeId] = useState<string | null>(null);
  const [incomePerson, setIncomePerson] = useState('');
  const [incomeAmount, setIncomeAmount] = useState('');
  const [incomeEarlier, setIncomeEarlier] = useState<{ amount: string; until: string }[]>([]);
  const [incomeError, setIncomeError] = useState('');
  const [addingIncome, setAddingIncome] = useState(false);

  const [budgetGoals, setBudgetGoals] = useState<(BudgetGoal & { id: string })[]>([]);
  const [addingBudget, setAddingBudget] = useState(false);
  const [editingBudgetId, setEditingBudgetId] = useState<string | null>(null);
  const [budgetCategory, setBudgetCategory] = useState('');
  const [budgetAmount, setBudgetAmount] = useState('');
  const [budgetError, setBudgetError] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<
    { kind: 'card'; id: string } | { kind: 'mapping'; id: string } | { kind: 'expense'; id: string } | { kind: 'income'; id: string } | { kind: 'budget'; id: string } | null
  >(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [yearBusy, setYearBusy] = useState<string | null>(null);
  const [expandedMappingGroups, setExpandedMappingGroups] = useState<Set<string>>(new Set());

  const catVersion = categoriesVersion();
  const categorySelectOptions = useMemo((): { value: string; label: string }[] => {
    const cats = allCategories();
    const seen = new Set<string>(cats);
    const out: { value: string; label: string }[] = cats.map((c) => ({ value: c, label: c }));
    for (const m of mappings) {
      if (!seen.has(m.category)) {
        seen.add(m.category);
        out.push({ value: m.category, label: m.category });
      }
    }
    return out.sort((a, b) => a.label.localeCompare(b.label));
    // catVersion: recompute when the household adds a category
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mappings, catVersion]);

  const normalizeMappingPattern = (raw: string) => raw.trim().toLowerCase();

  const fetchMappings = useCallback(async () => {
    const q = query(collection(db, 'households', householdId, 'categoryMappings'), orderBy('merchantPattern'));
    const snap = await getDocs(q);
    setMappings(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Mapping)));
  }, [householdId]);

  const fetchCardProfiles = useCallback(async () => {
    const snap = await getDocs(collection(db, 'households', householdId, 'cardProfiles'));
    setCardProfiles(snap.docs.map((d) => ({ id: d.id, ...d.data() } as CardProfile & { id: string })));
  }, [householdId]);

  const fetchFixedExpenses = useCallback(async () => {
    try {
      const snap = await getDocs(
        query(collection(db, 'households', householdId, 'fixedExpenses'), orderBy('label'))
      );
      setFixedExpenses(snap.docs.map((d) => ({ id: d.id, ...d.data() } as FixedExpense & { id: string })));
    } catch {
      setFixedExpenses([]);
    }
  }, [householdId]);

  const fetchIncomeSources = useCallback(async () => {
    try {
      const snap = await getDocs(
        query(collection(db, 'households', householdId, 'incomeSources'), orderBy('person'))
      );
      setIncomeSources(snap.docs.map((d) => ({ id: d.id, ...d.data() } as IncomeSource & { id: string })));
    } catch {
      setIncomeSources([]);
    }
  }, [householdId]);

  const fetchBudgetGoals = useCallback(async () => {
    try {
      const snap = await getDocs(collection(db, 'households', householdId, 'budgetGoals'));
      setBudgetGoals(
        snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as BudgetGoal & { id: string }))
          .sort((a, b) => a.category.localeCompare(b.category))
      );
    } catch {
      setBudgetGoals([]);
    }
  }, [householdId]);

  useEffect(() => {
    fetchMappings();
    fetchCardProfiles();
    fetchFixedExpenses();
    fetchIncomeSources();
    fetchBudgetGoals();
  }, [fetchMappings, fetchCardProfiles, fetchFixedExpenses, fetchIncomeSources, fetchBudgetGoals]);

  const deleteMappingDoc = async (id: string) => {
    await deleteDoc(doc(db, 'households', householdId, 'categoryMappings', id));
    fetchMappings();
  };

  const openAddExpense = () => {
    setAddingExpense(true);
    setEditingExpenseId(null);
    setExpenseLabel('');
    setExpenseAmount('');
    setExpenseCategory('Utilities');
    setExpenseStartDate(thisMonth());
    setExpensePaidOff(false);
    setExpenseLastMonth(thisMonth());
    setExpenseSavedAmount(null);
    setExpenseEarlier([]);
    setExpenseError('');
  };

  const openEditExpense = (e: FixedExpense & { id: string }) => {
    setAddingExpense(false);
    setEditingExpenseId(e.id);
    setExpenseLabel(e.label);
    setExpenseAmount(String(e.amount));
    setExpenseCategory(e.category);
    setExpensePaidOff(!!e.endDate);
    setExpenseLastMonth(e.endDate ? e.endDate.slice(0, 7) : thisMonth());
    setExpenseSavedAmount(e.amount);
    setExpenseChangeKind('from');
    setExpenseChangeFrom(thisMonth());
    const amounts = expenseAmounts(e);
    setExpenseEarlier(amounts.slice(0, -1).map((a) => ({ amount: String(a.amount), from: a.from })));
    setExpenseStartDate(amounts[amounts.length - 1].from);
    setExpenseError('');
  };

  const closeExpenseModal = () => {
    setAddingExpense(false);
    setEditingExpenseId(null);
    setExpenseError('');
  };

  const expenseAmountChanged = expenseSavedAmount !== null && expenseAmount.trim() !== '' && Number(expenseAmount) !== expenseSavedAmount;

  const saveExpense = async () => {
    const label = expenseLabel.trim();
    if (!label) { setExpenseError('Name is required.'); return; }
    const amount = parseFloat(expenseAmount);
    if (!Number.isFinite(amount) || amount < 0) { setExpenseError('Enter the monthly amount. 0 is fine.'); return; }
    const amounts = expenseEarlier
      .filter((e) => e.amount.trim() || e.from)
      .map((e) => ({ amount: parseFloat(e.amount), from: e.from }));
    if (expenseAmountChanged && expenseChangeKind === 'from') {
      if (expenseChangeFrom <= expenseStartDate) {
        setExpenseError(`The old amount started in ${monthName(expenseStartDate)}. Pick a later month, or choose “I entered it wrong”.`);
        return;
      }
      amounts.push({ amount: expenseSavedAmount!, from: expenseStartDate }, { amount, from: expenseChangeFrom });
    } else {
      amounts.push({ amount, from: expenseStartDate });
    }
    const built = buildExpenseHistory(amounts, expensePaidOff ? expenseLastMonth : null);
    if ('error' in built) { setExpenseError(built.error); return; }
    setExpenseError('');

    const { endDate, ...history } = built;
    const data: Omit<FixedExpense, 'id'> = { label, category: expenseCategory, frequency: 'monthly', ...history };

    try {
      if (editingExpenseId) {
        await updateDoc(doc(db, 'households', householdId, 'fixedExpenses', editingExpenseId), { ...data, endDate: endDate ?? deleteField() });
      } else {
        await addDoc(collection(db, 'households', householdId, 'fixedExpenses'), endDate ? { ...data, endDate } : data);
      }
      closeExpenseModal();
      fetchFixedExpenses();
    } catch (err) {
      console.error('Save expense error:', err);
      setExpenseError(err instanceof Error ? err.message : 'Could not save.');
    }
  };

  const saveBudget = async () => {
    if (!editingBudgetId && !budgetCategory) { setBudgetError('Select a category.'); return; }
    const amount = parseFloat(budgetAmount);
    if (!amount || amount <= 0) { setBudgetError('Enter a valid amount.'); return; }
    setBudgetError('');
    try {
      if (editingBudgetId) {
        await updateDoc(doc(db, 'households', householdId, 'budgetGoals', editingBudgetId), { monthlyAmount: amount });
      } else {
        await addDoc(collection(db, 'households', householdId, 'budgetGoals'), { category: budgetCategory, monthlyAmount: amount });
      }
      setAddingBudget(false);
      setEditingBudgetId(null);
      fetchBudgetGoals();
    } catch (err) {
      console.error('Save budget error:', err);
      setBudgetError(err instanceof Error ? err.message : 'Could not save.');
    }
  };

  const openAddIncome = () => {
    setAddingIncome(true);
    setEditingIncomeId(null);
    setIncomePerson('');
    setIncomeAmount('');
    setIncomeEarlier([]);
    setIncomeError('');
  };

  const openEditIncome = (inc: IncomeSource & { id: string }) => {
    setAddingIncome(false);
    setEditingIncomeId(inc.id);
    setIncomePerson(inc.person);
    setIncomeAmount(String(inc.amount));
    setIncomeEarlier((inc.earlier ?? []).map((e) => ({ amount: String(e.amount), until: e.until })));
    setIncomeError('');
  };

  const closeIncomeModal = () => {
    setAddingIncome(false);
    setEditingIncomeId(null);
    setIncomeError('');
  };

  const saveIncome = async () => {
    const person = incomePerson.trim();
    if (!person) { setIncomeError('Name is required.'); return; }
    const amount = parseFloat(incomeAmount);
    if (!amount || amount <= 0) { setIncomeError('Enter a valid amount.'); return; }
    const earlier = incomeEarlier
      .filter((e) => e.amount.trim() || e.until)
      .map((e) => ({ amount: parseFloat(e.amount), until: e.until }));
    if (earlier.some((e) => !e.amount || e.amount <= 0 || !/^\d{4}-\d{2}$/.test(e.until))) {
      setIncomeError('Each earlier amount needs an amount and the last month it was earned.');
      return;
    }
    earlier.sort((a, b) => a.until.localeCompare(b.until));
    setIncomeError('');

    const data: Omit<IncomeSource, 'id'> = { person, amount, earlier };

    try {
      if (editingIncomeId) {
        await updateDoc(doc(db, 'households', householdId, 'incomeSources', editingIncomeId), data);
      } else {
        await addDoc(collection(db, 'households', householdId, 'incomeSources'), data);
      }
      closeIncomeModal();
      fetchIncomeSources();
    } catch (err) {
      console.error('Save income error:', err);
      setIncomeError(err instanceof Error ? err.message : 'Could not save.');
    }
  };

  const mappingPatternTaken = (normalized: string, exceptId?: string) =>
    mappings.some(
      (m) => normalizeMappingPattern(m.merchantPattern) === normalized && m.id !== exceptId
    );

  const startEditMapping = (m: Mapping) => {
    setEditingMappingId(m.id);
    setEditMappingPattern(m.merchantPattern);
    setEditMappingCategory(m.category);
    setEditMappingError('');
  };

  const cancelEditMapping = () => {
    setEditingMappingId(null);
    setEditMappingError('');
  };

  const saveEditMapping = async () => {
    if (!editingMappingId) return;
    const normalized = normalizeMappingPattern(editMappingPattern);
    if (!normalized) {
      setEditMappingError('Pattern cannot be empty.');
      return;
    }
    if (mappingPatternTaken(normalized, editingMappingId)) {
      setEditMappingError('Another rule already uses this pattern.');
      return;
    }
    if (!categorySelectOptions.some((o) => o.value === editMappingCategory)) {
      setEditMappingError('Pick a valid category.');
      return;
    }
    setEditMappingError('');
    try {
      await updateDoc(doc(db, 'households', householdId, 'categoryMappings', editingMappingId), {
        merchantPattern: normalized,
        category: editMappingCategory,
      });
      setEditingMappingId(null);
      fetchMappings();
    } catch (err) {
      console.error('Save mapping error:', err);
      setEditMappingError(err instanceof Error ? err.message : 'Could not save.');
    }
  };

  const deleteCardDoc = async (id: string) => {
    await deleteDoc(doc(db, 'households', householdId, 'cardProfiles', id));
    fetchCardProfiles();
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      if (deleteTarget.kind === 'card') {
        await deleteCardDoc(deleteTarget.id);
      } else if (deleteTarget.kind === 'expense') {
        await deleteDoc(doc(db, 'households', householdId, 'fixedExpenses', deleteTarget.id));
        fetchFixedExpenses();
      } else if (deleteTarget.kind === 'income') {
        await deleteDoc(doc(db, 'households', householdId, 'incomeSources', deleteTarget.id));
        fetchIncomeSources();
      } else if (deleteTarget.kind === 'budget') {
        await deleteDoc(doc(db, 'households', householdId, 'budgetGoals', deleteTarget.id));
        fetchBudgetGoals();
      } else {
        await deleteMappingDoc(deleteTarget.id);
      }
      setDeleteTarget(null);
    } catch (err) {
      console.error('Delete error:', err);
    } finally {
      setDeleteBusy(false);
    }
  };

  const deleteDetailLine = useMemo(() => {
    if (!deleteTarget) return '';
    if (deleteTarget.kind === 'card') {
      const p = cardProfiles.find((c) => c.id === deleteTarget.id);
      return p
        ? `The card “${p.cardLabel}” (${p.bankName}) will be removed.`
        : 'This card will be removed.';
    }
    if (deleteTarget.kind === 'expense') {
      const e = fixedExpenses.find((x) => x.id === deleteTarget.id);
      return e
        ? `The fixed expense “${e.label}” ($${e.amount}/mo) will be removed.`
        : 'This fixed expense will be removed.';
    }
    if (deleteTarget.kind === 'income') {
      const inc = incomeSources.find((x) => x.id === deleteTarget.id);
      return inc
        ? `The income source for “${inc.person}” will be removed.`
        : 'This income source will be removed.';
    }
    if (deleteTarget.kind === 'budget') {
      const bg = budgetGoals.find((x) => x.id === deleteTarget.id);
      return bg
        ? `The budget for “${bg.category}” ($${bg.monthlyAmount}/mo) will be removed.`
        : 'This budget will be removed.';
    }
    const m = mappings.find((x) => x.id === deleteTarget.id);
    return m
      ? `The mapping “${m.merchantPattern}” → ${m.category} will be removed.`
      : 'This rule will be removed.';
  }, [deleteTarget, cardProfiles, mappings, fixedExpenses, budgetGoals, incomeSources]);

  const onDrop = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    setAddCardError('');
    setAddCardStep('processing');

    try {
      const buffer = await files[0].arrayBuffer();
      const pdfText = await extractText(new Uint8Array(buffer.slice(0)));
      const parsed = await parseStatement(new Uint8Array(buffer.slice(0)), []);

      const merchantMap = new Map<string, string>();
      for (const txn of parsed.transactions) {
        if (txn.isCredit) continue;
        const pattern = extractMerchantPattern(txn.description);
        if (pattern && !merchantMap.has(pattern)) {
          merchantMap.set(pattern, txn.description);
        }
      }

      if (merchantMap.size === 0) {
        setAddCardError('No merchant transactions found. Try a different file.');
        setAddCardStep('upload');
        return;
      }

      const descriptions = Array.from(merchantMap.values());
      const generateMappings = httpsCallable<
        { descriptions: string[]; pdfText: string; customCategories?: string[] },
        GenerateResult
      >(functions, 'generateMappings');

      const result = await generateMappings({ descriptions, pdfText, customCategories: customCategories.map((c) => c.name) });

      // Save card profile
      const profile: Omit<CardProfile, 'id'> = {
        cardLabel: newCardLabel.trim(),
        bankName: result.data.profile.bankName || 'Unknown',
        cardholders: result.data.profile.cardholders || [],
        cardholderPatterns: result.data.profile.cardholderPatterns || [],
        hasSections: result.data.profile.hasSections ?? false,
        useTwoDateFormat: result.data.profile.useTwoDateFormat ?? true,
        creditIndicator: result.data.profile.creditIndicator || 'CR',
        ...(result.data.profile.totalsLabels ? { totalsLabels: result.data.profile.totalsLabels } : {}),
      };
      const cardProfileRef = await addDoc(collection(db, 'households', householdId, 'cardProfiles'), profile);

      // Build Claude category lookup
      const claudeCategories = new Map<string, string>();
      for (const m of result.data.mappings) {
        const key = m.merchantPattern?.toLowerCase().trim();
        if (key && m.category) claudeCategories.set(key, m.category);
      }

      // Save new mappings using our extractMerchantPattern (skip duplicates)
      const existingPatterns = new Set(mappings.map((m) => m.merchantPattern));
      const mappingsCol = collection(db, 'households', householdId, 'categoryMappings');
      let count = 0;

      for (const [pattern, desc] of merchantMap) {
        if (existingPatterns.has(pattern)) continue;
        existingPatterns.add(pattern);

        let category = 'Other';
        const descLower = desc.toLowerCase();
        const patternWords = pattern.split(/\s+/);

        for (const [claudePattern, claudeCategory] of claudeCategories) {
          if (
            descLower.includes(claudePattern) ||
            claudePattern.includes(pattern) ||
            patternWords.some((w) => w.length > 2 && claudePattern.includes(w)) ||
            claudePattern.split(/\s+/).some((w: string) => w.length > 2 && descLower.includes(w))
          ) {
            category = claudeCategory;
            break;
          }
        }

        // Don't save "Other" mappings — let the built-in keyword engine handle those
        if (category === 'Other') continue;

        await addDoc(mappingsCol, { merchantPattern: pattern, category, cardProfileId: cardProfileRef.id });
        count++;
      }

      // Re-parse with new profile + all mappings, then save statement & transactions
      const allMappingsSnap = await getDocs(collection(db, 'households', householdId, 'categoryMappings'));
      const allMappings = allMappingsSnap.docs.map((d) => d.data() as { merchantPattern: string; category: string });

      // Keep a copy of bytes for re-parse (pdfjs detaches ArrayBuffer)
      const fileBytes = new Uint8Array(buffer.slice(0));
      let reParsed = await parseStatement(new Uint8Array(fileBytes), allMappings, profile as CardProfile);
      if (reParsed.transactions.length === 0) {
        reParsed = await parseStatement(new Uint8Array(fileBytes), allMappings);
      }

      let txnCount = 0;
      // Check for duplicate statement
      const existingStmtSnap = reParsed.statementDate
        ? await getDocs(
            query(
              collection(db, 'households', householdId, 'statements'),
              where('statementDate', '==', reParsed.statementDate)
            )
          )
        : null;

      if ((!existingStmtSnap || existingStmtSnap.empty) && reParsed.transactions.length > 0) {
        const stmtRef = await addDoc(collection(db, 'households', householdId, 'statements'), {
          filename: files[0].name,
          statementDate: reParsed.statementDate,
          periodStart: reParsed.periodStart,
          periodEnd: reParsed.periodEnd,
          totalBalance: reParsed.totalBalance,
          uploadedAt: Timestamp.now(),
          cardProfileId: cardProfileRef.id,
        });

        const txnCol = collection(db, 'households', householdId, 'transactions');
        for (let i = 0; i < reParsed.transactions.length; i += 500) {
          const batch = writeBatch(db);
          const chunk = reParsed.transactions.slice(i, i + 500);
          for (const txn of chunk) {
            const ref = doc(txnCol);
            batch.set(ref, {
              statementId: stmtRef.id,
              transDate: txn.transDate,
              postingDate: txn.postingDate,
              description: txn.description,
              amount: txn.amount,
              isCredit: txn.isCredit,
              cardholder: txn.cardholder,
              category: txn.category,
              confirmed: txn.confirmed,
              cardProfileId: cardProfileRef.id,
            });
          }
          await batch.commit();
        }
        txnCount = reParsed.transactions.length;
      }

      const txnMsg = txnCount > 0 ? ` and ${txnCount} transactions imported` : '';
      setAddCardResult(`${profile.bankName} card added with ${count} new mappings${txnMsg}.`);
      setAddCardStep('done');
      fetchCardProfiles();
      fetchMappings();
    } catch (err) {
      console.error('Add card error:', err);
      setAddCardError(err instanceof Error ? err.message : 'Something went wrong.');
      setAddCardStep('upload');
    }
  }, [householdId, newCardLabel, mappings, fetchCardProfiles, fetchMappings, customCategories]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'application/pdf': ['.pdf'] },
    maxFiles: 1,
    disabled: addCardStep !== 'upload',
  });

  const startAddCard = () => {
    setEditingCardId(null);
    setEditCardError('');
    setNewCardLabel('');
    setAddCardError('');
    setAddCardResult('');
    setAddCardStep('label');
  };

  const startEditCard = (p: CardProfile & { id: string }) => {
    setAddCardStep('idle');
    setAddCardError('');
    setAddCardResult('');
    setEditingCardId(p.id);
    setEditCardLabel(p.cardLabel);
    setEditBankName(p.bankName);
    setEditCardholders(p.cardholders.join(', '));
    setEditCardholderPatterns(p.cardholderPatterns.join(', '));
    setEditHasSections(p.hasSections);
    setEditCardError('');
  };

  const cancelEditCard = () => {
    setEditingCardId(null);
    setEditCardError('');
  };

  const cancelAddCard = () => {
    setAddCardStep('idle');
    setNewCardLabel('');
    setAddCardError('');
    setAddCardResult('');
  };

  const closeAddCardModal = () => {
    if (addCardStep === 'processing') return;
    cancelAddCard();
  };

  const saveEditCard = async () => {
    if (!editingCardId) return;
    const label = editCardLabel.trim();
    if (!label) {
      setEditCardError('Give your card a name');
      return;
    }
    setEditCardError('');
    const holders = editCardholders
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const patterns = editCardholderPatterns
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      await updateDoc(doc(db, 'households', householdId, 'cardProfiles', editingCardId), {
        cardLabel: label,
        bankName: editBankName.trim() || 'Unknown',
        cardholders: holders,
        cardholderPatterns: patterns,
        hasSections: editHasSections,
      });
      setEditingCardId(null);
      fetchCardProfiles();
    } catch (err) {
      console.error('Save card error:', err);
      setEditCardError(err instanceof Error ? err.message : 'Could not save.');
    }
  };

  const [codeCopied, setCodeCopied] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [memberCount, setMemberCount] = useState(0);

  // Fetch member count when delete modal opens
  useEffect(() => {
    if (!showDeleteConfirm || !householdId) return;
    getDocs(collection(db, 'households', householdId, 'members')).then((snap) => {
      setMemberCount(snap.size);
    });
  }, [showDeleteConfirm, householdId]);

  return (
    <div className="mappings-page settings-page">
      <nav className="settings-nav" aria-label="Settings">
        {SETTINGS_GROUPS.map((g) => (
          <button
            key={g.id}
            type="button"
            className={`settings-nav-item${group === g.id ? ' is-active' : ''}`}
            aria-current={group === g.id ? 'page' : undefined}
            onClick={() => openGroup(g.id)}
          >
            <g.Icon size={16} aria-hidden="true" />
            {g.label}
          </button>
        ))}
      </nav>

      <div className="settings-panel">
        {group === 'cards' && (
          <>
          {/* Card Profiles Section */}
          <div className="section-head">
            <div className="section-head-text">
              <h2 className="mappings-page-section-title">Credit cards</h2>
              <p className="hint">
                How each card's statements are read.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-sm section-head-action"
              onClick={startAddCard}
              disabled={addCardStep !== 'idle'}
            >
              Add card
            </button>
          </div>

          <div className="table-wrapper">
            <table className="transactions-table mappings-cards-table">
              <thead>
                <tr>
                  <th>Card</th>
                  <th>Bank</th>
                  <th>Cardholders</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {cardProfiles.map((p) => (
                  <tr key={p.id}>
                    <td className="mapping-cell-primary">
                      <strong>{p.cardLabel}</strong>
                    </td>
                    <td className="mapping-cell-meta">{p.bankName}</td>
                    <td className="mapping-cell-meta2">{p.cardholders.join(', ') || '—'}</td>
                    <td className="mapping-cell-actions">
                      <button type="button" className="btn btn-xs" onClick={() => startEditCard(p)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs btn-destructive"
                        onClick={() => setDeleteTarget({ kind: 'card', id: p.id })}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Automatic purchases Section */}
          <h2 className="mappings-page-section-title">Automatic purchases</h2>
          <p className="hint">
                Purchases from BMO alert emails show up as they happen. Your statement upload still checks them.
              </p>
          <div className="table-wrapper">
            <table className="transactions-table fixed-expenses-table">
              <thead>
                <tr>
                  <th>Source</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="mapping-cell-primary"><strong>BMO purchase alerts</strong></td>
                  <td className="mapping-cell-meta">
                    {!alertStatus?.connectedAt
                      ? 'Not set up'
                      : alertStatus.off
                        ? 'Off. New alerts are ignored.'
                      : alertStatus.lastReceivedAt
                        ? `Connected. Last purchase added ${whenText(alertStatus.lastReceivedAt)}.`
                        : `Connected ${whenText(alertStatus.connectedAt)}. Waiting for the first alert.`}
                  </td>
                  <td className="mapping-cell-actions">
                    <div className="summary-email-actions">
                      {alertStatus?.connectedAt && (
                        <button type="button" className="btn btn-xs btn-destructive" disabled={alertBusy} onClick={disconnectAlerts}>Disconnect</button>
                      )}
                      <button
                        type="button"
                        className="btn btn-xs"
                        onClick={openAlertSetup}
                        disabled={!!alertStatus?.connectedAt}
                        title={alertStatus?.connectedAt ? 'Already set up. To start over, Disconnect first.' : undefined}
                      >
                        Set up
                      </button>
                      {alertStatus?.connectedAt && (
                        <label className="fixed-expense-toggle" title={alertStatus.off ? 'Off' : 'On'}>
                          <input
                            type="checkbox"
                            aria-label="Automatic purchases"
                            checked={!alertStatus.off}
                            onChange={(e) => setAlertsOn(e.target.checked)}
                          />
                          <span className="fixed-expense-toggle-track" />
                        </label>
                      )}
                    </div>
                  </td>
                </tr>
                {(alertStatus?.endingsSeen ?? []).map((ending) => {
                  const owner = cardProfiles.find((p) => p.alertEndings && ending in p.alertEndings);
                  const value = owner ? `${owner.id}|${owner.alertEndings![ending]}` : '';
                  return (
                    <tr key={ending}>
                      <td className="mapping-cell-primary">Card ending {ending}</td>
                      <td className="mapping-cell-meta">{owner ? `${owner.alertEndings![ending] || 'No one'} on ${owner.cardLabel}` : 'Whose card is this?'}</td>
                      <td className="mapping-cell-actions">
                        <FilterSelect
                          value={value}
                          onChange={(v) => assignCardEnding(ending, v)}
                          options={[
                            { value: '', label: 'Not assigned' },
                            ...cardProfiles.flatMap((p) => p.cardholders.map((name) => ({
                              value: `${p.id}|${name}`,
                              label: cardProfiles.length > 1 ? `${name.split(' ')[0] || name} · ${p.cardLabel}` : name,
                            }))),
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}

        {group === 'plan' && (
          <>
          {/* Income Section */}
          <div className="section-head">
            <div className="section-head-text">
              <h2 className="mappings-page-section-title">Income</h2>
              <p className="hint">
                Monthly income per person, for the surplus on the dashboard.
              </p>
            </div>
            <button type="button" className="btn btn-sm section-head-action" onClick={openAddIncome}>
              Add income
            </button>
          </div>

          <div className="table-wrapper">
            <table className="transactions-table mappings-income-table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Monthly income</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {incomeSources.map((inc) => (
                  <tr key={inc.id}>
                    <td className="mapping-cell-primary">
                      <strong>{inc.person}</strong>
                    </td>
                    <td className="mapping-cell-meta income-amount">
                      <span className="income-now">
                        ${inc.amount.toLocaleString('en-CA', { minimumFractionDigits: 2 })}/mo
                        {(inc.earlier ?? []).length > 0 && (
                          <span className="income-badge">Current, since {monthName(nextMonth(inc.earlier![inc.earlier!.length - 1].until))}</span>
                        )}
                      </span>
                      {/* Earlier amounts, newest first, each with the months it covered */}
                      {[...(inc.earlier ?? [])].map((e, i, all) => ({ e, from: i > 0 ? nextMonth(all[i - 1].until) : null })).reverse().map(({ e, from }) => (
                        <span key={e.until} className="income-earlier">
                          ${e.amount.toLocaleString('en-CA', { minimumFractionDigits: 2 })}/mo, {from ? monthRange(from, e.until) : `until ${monthName(e.until)}`}
                        </span>
                      ))}
                    </td>
                    <td className="mapping-cell-actions">
                      <button type="button" className="btn btn-xs" onClick={() => openEditIncome(inc)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs btn-destructive"
                        onClick={() => setDeleteTarget({ kind: 'income', id: inc.id })}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
                {incomeSources.length === 0 && (
                  <tr>
                    <td colSpan={3} className="empty-state" style={{ padding: '20px 14px', borderBottom: 'none' }}>
                      No income sources yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Fixed Expenses Section */}
          <div className="section-head">
            <div className="section-head-text">
              <h2 className="mappings-page-section-title">Fixed expenses</h2>
              <p className="hint">
                Bills paid outside your cards, like rent and utilities. Counted in your spending.
              </p>
            </div>
            <button type="button" className="btn btn-sm section-head-action" onClick={openAddExpense}>
              Add expense
            </button>
          </div>

          <div className="table-wrapper">
            <table className="transactions-table fixed-expenses-table">
              <thead>
                <tr>
                  <th>Expense</th>
                  <th>Amount</th>
                  <th>Category</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {fixedExpenses.map((e) => (
                  <tr key={e.id}>
                    <td className="mapping-cell-primary">
                      <strong>{e.label}</strong>
                      {e.endDate && e.endDate.slice(0, 7) <= thisMonth() && <span className="fixed-expense-ended"> (ended)</span>}
                      {/* Totals only count a bill from its start month, so show it */}
                      {e.startDate && (
                        <span className="income-earlier">
                          {e.endDate ? monthRange(e.startDate.slice(0, 7), e.endDate.slice(0, 7)) : `Since ${monthName(e.startDate.slice(0, 7))}`}
                        </span>
                      )}
                    </td>
                    <td className="mapping-cell-meta fixed-expense-amount">
                      <span className="income-now">
                        ${e.amount.toLocaleString('en-CA', { minimumFractionDigits: 2 })}/mo
                        {(e.earlier ?? []).length > 0 && (
                          <span className="income-badge">{e.endDate ? 'Last' : 'Current'}, since {monthName(nextMonth(e.earlier![e.earlier!.length - 1].until))}</span>
                        )}
                      </span>
                      {/* Earlier amounts, newest first, each with the months it covered */}
                      {[...(e.earlier ?? [])].map((x, i, all) => ({ x, from: i > 0 ? nextMonth(all[i - 1].until) : e.startDate.slice(0, 7) })).reverse().map(({ x, from }) => (
                        <span key={x.until} className="income-earlier">
                          ${x.amount.toLocaleString('en-CA', { minimumFractionDigits: 2 })}/mo, {monthRange(from, x.until)}
                        </span>
                      ))}
                    </td>
                    <td className="mapping-cell-meta2">
                      <span className={`category-badge cat-${e.category.toLowerCase().replace(/[^a-z]/g, '-')}`}>
                        {e.category}
                      </span>
                    </td>
                    <td className="mapping-cell-actions">
                      <button type="button" className="btn btn-xs" onClick={() => openEditExpense(e)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs btn-destructive"
                        onClick={() => setDeleteTarget({ kind: 'expense', id: e.id })}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
                {fixedExpenses.length === 0 && (
                  <tr>
                    <td colSpan={4} className="empty-state" style={{ padding: '20px 14px', borderBottom: 'none' }}>
                      No fixed expenses yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Budget Section */}
          <div className="section-head">
            <div className="section-head-text">
              <h2 className="mappings-page-section-title">Budget</h2>
              <p className="hint">
                Monthly limits per category, marked on the dashboard.
              </p>
            </div>
            <button type="button" className="btn btn-sm section-head-action" onClick={() => {
              setAddingBudget(true);
              setBudgetCategory('');
              setBudgetAmount('');
              setBudgetError('');
            }}>
              Add budget
            </button>
          </div>

          <div className="table-wrapper">
            <table className="transactions-table fixed-expenses-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Monthly limit</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {budgetGoals.map((bg) => (
                  <tr key={bg.id}>
                    <td className="mapping-cell-primary">
                      <strong>{bg.category}</strong>
                    </td>
                    <td className="mapping-cell-meta fixed-expense-amount">
                      ${bg.monthlyAmount.toLocaleString('en-CA', { minimumFractionDigits: 2 })}/mo
                    </td>
                    <td className="mapping-cell-actions">
                      <button type="button" className="btn btn-xs" onClick={() => {
                        setEditingBudgetId(bg.id);
                        setBudgetCategory(bg.category);
                        setBudgetAmount(String(bg.monthlyAmount));
                        setBudgetError('');
                      }}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs btn-destructive"
                        onClick={() => setDeleteTarget({ kind: 'budget', id: bg.id })}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
                {budgetGoals.length === 0 && (
                  <tr>
                    <td colSpan={3} className="empty-state" style={{ padding: '20px 14px', borderBottom: 'none' }}>
                      No budget limits set.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </>
        )}

        {group === 'categories' && (
          <>
          <CategoriesSettings householdId={householdId} categories={customCategories} onChange={onCustomCategoriesChange} />

          {/* Mappings Section */}
          <h2 className="mappings-page-section-title">Store rules</h2>
          <p className="hint">Saved when you set a store\'s category. New purchases from that store use it.</p>

          {mappings.length === 0 ? (
            <p className="empty-state">
              No custom mappings yet. Confirm or edit transaction categories from the Transactions tab to build rules here.
            </p>
          ) : (
            (() => {
              // Group mappings by card
              const byCard = new Map<string, Mapping[]>();
              const ungrouped: Mapping[] = [];
              for (const m of mappings) {
                if (m.cardProfileId) {
                  if (!byCard.has(m.cardProfileId)) byCard.set(m.cardProfileId, []);
                  byCard.get(m.cardProfileId)!.push(m);
                } else {
                  ungrouped.push(m);
                }
              }
              const groups: { key: string; label: string; items: Mapping[] }[] = [];
              for (const [profileId, items] of byCard) {
                const profile = cardProfiles.find((p) => p.id === profileId);
                groups.push({
                  key: profileId,
                  label: profile ? `${profile.cardLabel} (${profile.bankName})` : 'Unknown Card',
                  items,
                });
              }
              if (ungrouped.length > 0) {
                groups.push({ key: '__general__', label: 'General', items: ungrouped });
              }

              const toggleGroup = (key: string) => {
                setExpandedMappingGroups((prev) => {
                  const next = new Set(prev);
                  if (next.has(key)) next.delete(key); else next.add(key);
                  return next;
                });
              };

              return groups.map((group) => {
                const isExpanded = expandedMappingGroups.has(group.key);
                return (
                  <div key={group.key} className="mappings-card-group">
                    <button
                      type="button"
                      className="mappings-card-group-header"
                      onClick={() => toggleGroup(group.key)}
                      aria-expanded={isExpanded}
                    >
                      <span className="mappings-card-group-chevron" data-expanded={isExpanded}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="9 6 15 12 9 18" />
                        </svg>
                      </span>
                      <span className="mappings-card-group-label">{group.label}</span>
                      <span className="mappings-card-group-count">{group.items.length} mapping{group.items.length !== 1 ? 's' : ''}</span>
                    </button>
                    {isExpanded && (
                      <div className="table-wrapper">
                        <table className="transactions-table mappings-rules-table">
                          <thead>
                            <tr>
                              <th>Merchant Pattern</th>
                              <th>Category</th>
                              <th></th>
                            </tr>
                          </thead>
                          <tbody>
                            {group.items.map((m) => (
                              <tr key={m.id}>
                                <td className="mapping-pattern-cell">
                                  <code className="mapping-pattern-badge">{m.merchantPattern}</code>
                                </td>
                                <td className="mapping-category-cell">
                                  <span
                                    className={`category-badge cat-${m.category.toLowerCase().replace(/[^a-z]/g, '-')}`}
                                  >
                                    {m.category}
                                  </span>
                                </td>
                                <td className="mapping-cell-actions">
                                  <button type="button" className="btn btn-xs" onClick={() => startEditMapping(m)}>
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-xs btn-destructive"
                                    onClick={() => setDeleteTarget({ kind: 'mapping', id: m.id })}
                                  >
                                    Remove
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              });
            })()
          )}
          </>
        )}

        {group === 'household' && (
          <>
          <ThemeSettings />

          {/* Preferences */}
          <h2 className="mappings-page-section-title">Preferences</h2>
          <div className="table-wrapper">
            <table className="transactions-table fixed-expenses-table">
              <thead>
                <tr>
                  <th>Setting</th>
                  <th>Description</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="mapping-cell-primary"><strong>Blur amounts</strong></td>
                  <td className="mapping-cell-meta">Hide amounts on this device.</td>
                  <td className="mapping-cell-actions">
                    <label className="fixed-expense-toggle">
                      <input type="checkbox" checked={blurAmounts} onChange={(e) => onBlurAmountsChange(e.target.checked)} />
                      <span className="fixed-expense-toggle-track" />
                    </label>
                  </td>
                </tr>
                <tr>
                  <td className="mapping-cell-primary"><strong>Exclude reimbursed</strong></td>
                  <td className="mapping-cell-meta">Count only what you paid, not money paid back.</td>
                  <td className="mapping-cell-actions">
                    <label className="fixed-expense-toggle">
                      <input type="checkbox" checked={excludeReimbursed} onChange={(e) => onExcludeReimbursedChange(e.target.checked)} />
                      <span className="fixed-expense-toggle-track" />
                    </label>
                  </td>
                </tr>
                <tr>
                  <td className="mapping-cell-primary"><strong>Statement month</strong></td>
                  <td className="mapping-cell-meta">The month a statement counts toward. Dec 4 – Jan 3 is December if spent, January if paid.</td>
                  <td className="mapping-cell-actions">
                    <FilterSelect
                      value={monthBasis}
                      onChange={(v) => {
                        onMonthBasisChange(asMonthBasis(v)).catch((err) => {
                          console.error('Failed to save statement month setting:', err);
                          alert('Could not save that setting. Please try again.');
                        });
                      }}
                      options={[
                        { value: 'spent', label: 'Month spent' },
                        { value: 'paid', label: 'Month paid' },
                      ]}
                    />
                  </td>
                </tr>
                {availableYears.length > 0 && (
                  <tr>
                    <td className="mapping-cell-primary"><strong>Year</strong></td>
                    <td className="mapping-cell-meta">The year the app shows.</td>
                    <td className="mapping-cell-actions">
                      <FilterSelect
                        value={selectedYear}
                        onChange={onYearChange}
                        options={[
                          ...availableYears.map((y) => ({ value: y, label: closedYears.includes(y) ? `${y} (closed)` : y })),
                          { value: '', label: 'All years' },
                        ]}
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Emails Section */}
          <h2 className="mappings-page-section-title">Emails</h2>
          <p className="hint">Sent to everyone in the household.</p>
          <div className="table-wrapper">
            <table className="transactions-table fixed-expenses-table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Description</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="mapping-cell-primary"><strong>Monthly summary</strong></td>
                  <td className="mapping-cell-meta">Spending, how it compares and where it went. Sent after each month's last upload.</td>
                  <td className="mapping-cell-actions">
                    <div className="summary-email-actions">
                      <button type="button" className="btn btn-xs" onClick={openSummaryPreview}>Preview</button>
                      <label className="fixed-expense-toggle" title={summaryEmail ? 'On' : 'Off'}>
                        <input
                          type="checkbox"
                          aria-label="Monthly summary email"
                          checked={summaryEmail}
                          onChange={(e) => {
                            onSummaryEmailChange(e.target.checked).catch((err) => {
                              console.error('Failed to save summary email setting:', err);
                              alert('Could not save that setting. Please try again.');
                            });
                          }}
                        />
                        <span className="fixed-expense-toggle-track" />
                      </label>
                    </div>
                  </td>
                </tr>
                {alertStatus?.connectedAt && (
                  <tr>
                    <td className="mapping-cell-primary"><strong>Statement period ended</strong></td>
                    <td className="mapping-cell-meta">When a statement period ends, how many purchases still need a look.</td>
                    <td className="mapping-cell-actions">
                      <div className="summary-email-actions">
                        <label className="fixed-expense-toggle" title={cycleReminder ? 'On' : 'Off'}>
                          <input
                            type="checkbox"
                            aria-label="Statement period ended email"
                            checked={cycleReminder}
                            onChange={(e) => { saveCycleReminder(e.target.checked); }}
                          />
                          <span className="fixed-expense-toggle-track" />
                        </label>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Year-end Section */}
          {availableYears.length > 0 && (
            <>
              <h2 className="mappings-page-section-title">Year-end</h2>
              <p className="hint">
                Closed years are read-only. You can reopen one any time.
              </p>
              <div className="table-wrapper">
                <table className="transactions-table fixed-expenses-table">
                  <thead>
                    <tr>
                      <th>Year</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {availableYears.map((year) => {
                      const closed = closedYears.includes(year);
                      return (
                        <tr key={year}>
                          <td className="mapping-cell-primary"><strong>{year}</strong></td>
                          <td className="mapping-cell-meta">{closed ? 'Closed' : 'Open'}</td>
                          <td className="mapping-cell-actions">
                            <button
                              type="button"
                              className="btn btn-xs"
                              disabled={yearBusy === year}
                              onClick={async () => {
                                setYearBusy(year);
                                try {
                                  await onYearClosedChange(year, !closed);
                                } catch (err) {
                                  console.error('Failed to update year:', err);
                                } finally {
                                  setYearBusy(null);
                                }
                              }}
                            >
                              {closed ? 'Reopen' : 'Close year'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* Account Section */}
          <h2 className="mappings-page-section-title">Account</h2>
          <p className="hint">Signed in as {userName}.</p>

          <div className="table-wrapper">
            <table className="transactions-table fixed-expenses-table">
              <thead>
                <tr>
                  <th>Setting</th>
                  <th>Value</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="mapping-cell-primary"><strong>Household</strong></td>
                  <td className="mapping-cell-meta">{householdName}</td>
                  <td className="mapping-cell-actions"></td>
                </tr>
                {inviteCode && (
                  <tr>
                    <td className="mapping-cell-primary"><strong>Invite code</strong></td>
                    <td className="mapping-cell-meta">{inviteCode}</td>
                    <td className="mapping-cell-actions">
                      <button
                        type="button"
                        className="btn btn-xs"
                        onClick={() => {
                          navigator.clipboard.writeText(inviteCode);
                          setCodeCopied(true);
                          setTimeout(() => setCodeCopied(false), 2500);
                        }}
                      >
                        Copy
                      </button>
                    </td>
                  </tr>
                )}
                <tr>
                  <td className="mapping-cell-primary"><strong>Sign out</strong></td>
                  <td className="mapping-cell-meta"></td>
                  <td className="mapping-cell-actions">
                    <button type="button" className="btn btn-xs" onClick={onLogout}>
                      Sign out
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Delete Account — always at the very bottom */}
          <div className="danger-card">
            <h3 className="danger-card-title">Delete account</h3>
            <p className="danger-card-desc">
              Permanently delete your account and its data. This can't be undone.
            </p>
            <div className="danger-card-actions">
              <button type="button" className="btn btn-xs btn-destructive" onClick={() => setShowDeleteConfirm(true)}>
                Delete account
              </button>
            </div>
          </div>
          </>
        )}
      </div>

      {/* Windows any group can open */}
      <Modal
        open={alertSetup.open}
        onClose={() => setAlertSetup({ open: false })}
        title="Set up automatic purchases"
        description="Do this once, on a computer, signed in to the Gmail that gets your BMO alerts."
        panelClassName="modal-panel--alert-setup"
      >
        <ModalBodyPanel>
          <ol className="alert-setup-steps">
            <li>Copy the script below. It has your household's own key in it, so keep it to yourself.</li>
            <li>Go to <a href="https://script.google.com/home/projects/create" target="_blank" rel="noreferrer">script.google.com</a> to make a new project. Replace everything in it with the script, then save.</li>
            <li>In the menu at the top, pick <strong>setup</strong> and press <strong>Run</strong>. Google asks you to allow it to read your Gmail and connect to an outside service. Allow both.</li>
          </ol>
          <p className="hint">
            From then on it checks every 10 minutes. It only reads emails from bmo.com, and moves purchase alerts out of your inbox once they're added. The script is shown once. To start over later, use Disconnect, then Set up.
          </p>
          {alertSetup.script ? (
            <textarea className="alert-setup-script" readOnly value={alertSetup.script} onFocus={(e) => e.currentTarget.select()} aria-label="Gmail script" />
          ) : alertSetup.making && !alertSetup.error ? (
            <p className="summary-preview-message">Making your key…</p>
          ) : (
            <div className="alert-setup-make">
              {alertSetup.error && <p className="summary-preview-message summary-preview-message--error">{alertSetup.error}</p>}
              <button type="button" className="btn btn-save" onClick={makeAlertScript}>Make my script</button>
            </div>
          )}
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          <button type="button" className="btn" disabled={!alertSetup.script} onClick={copyAlertScript}>
            {alertSetup.copied ? 'Copied' : 'Copy script'}
          </button>
          <button type="button" className="btn btn-save" onClick={() => setAlertSetup({ open: false })}>Done</button>
        </div>
      </Modal>

      <Modal
        open={summaryPreview.open}
        onClose={closeSummaryPreview}
        title="Monthly summary"
        description={summaryPreview.data ? summaryPreview.data.subject : 'The email for your latest month, as it would be sent.'}
        panelClassName="modal-panel--summary-preview"
      >
        <div className="summary-preview-frame">
          {summaryPreview.data ? (
            <iframe title="Monthly summary email preview" sandbox="" srcDoc={summaryPreview.data.html} />
          ) : (
            <p className={`summary-preview-message${summaryPreview.error ? ' summary-preview-message--error' : ''}`}>
              {summaryPreview.error ?? 'Making the preview…'}
            </p>
          )}
        </div>
        <div className="summary-preview-footer">
          <span className={`summary-test-status summary-test-status--${summaryTest.state}`} role="status">
            {summaryTest.message ?? (summaryEmail ? 'On. Everyone in the household gets this each month.' : 'Off. Switch it on to send this to everyone each month.')}
          </span>
          <div className="summary-preview-buttons">
            <button type="button" className="btn" disabled={summaryTest.state === 'sending' || !summaryPreview.data} onClick={sendTestSummary}>
              {summaryTest.state === 'sending' ? 'Sending…' : 'Send me a test'}
            </button>
            <button type="button" className="btn btn-save" onClick={closeSummaryPreview}>Done</button>
          </div>
        </div>
      </Modal>

      <Modal
        open={addCardStep !== 'idle'}
        onClose={closeAddCardModal}
        title={
          addCardStep === 'label'
            ? 'Add card'
            : addCardStep === 'upload'
              ? 'Upload statement'
              : addCardStep === 'processing'
                ? 'Adding card…'
                : 'Card added'
        }
        description={
          addCardStep === 'label'
            ? 'Name this card, then upload a sample statement so we can learn its format.'
            : addCardStep === 'upload'
              ? `PDF for “${newCardLabel}”.`
              : addCardStep === 'processing'
                ? 'Analyzing statement format and merchants…'
                : undefined
        }
        panelClassName="modal-panel--add-card"
        closeOnBackdropClick={addCardStep !== 'processing'}
        showCloseButton={addCardStep !== 'processing'}
      >
        {addCardStep === 'label' && (
          <>
            <ModalBodyPanel>
              <div className="edit-card-panel-fields">
                <label className="edit-card-field">
                  <span className="edit-card-field-label">Card name</span>
                  <input
                    type="text"
                    className="household-input"
                    placeholder="e.g. TD Visa"
                    value={newCardLabel}
                    onChange={(e) => setNewCardLabel(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newCardLabel.trim()) {
                        setAddCardError('');
                        setAddCardStep('upload');
                      }
                    }}
                  />
                </label>
              </div>
            </ModalBodyPanel>
            <div className="edit-card-panel-actions">
              <button type="button" className="btn" onClick={cancelAddCard}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-save"
                onClick={() => {
                  if (!newCardLabel.trim()) {
                    setAddCardError('Give your card a name');
                    return;
                  }
                  setAddCardError('');
                  setAddCardStep('upload');
                }}
              >
                Next
              </button>
            </div>
            {addCardError && <p className="login-error household-inline-error edit-card-panel-error">{addCardError}</p>}
          </>
        )}
        {addCardStep === 'upload' && (
          <>
            <ModalBodyPanel>
              <div
                {...getRootProps()}
                className={`dropzone add-card-dropzone ${isDragActive ? 'active' : ''}`}
              >
                <input {...getInputProps()} />
                <div className="dropzone-content">
                  <p>{isDragActive ? 'Drop here...' : 'Drag & drop a statement PDF'}</p>
                </div>
              </div>
            </ModalBodyPanel>
            <div className="edit-card-panel-actions">
              <button type="button" className="btn" onClick={cancelAddCard}>
                Cancel
              </button>
            </div>
            {addCardError && <p className="login-error household-inline-error edit-card-panel-error">{addCardError}</p>}
          </>
        )}
        {addCardStep === 'processing' && (
          <ModalBodyPanel>
            <div className="onboarding-processing">
              <div className="upload-spinner" />
              <p>This may take a moment.</p>
            </div>
          </ModalBodyPanel>
        )}
        {addCardStep === 'done' && (
          <>
            <ModalBodyPanel>
              <p className="add-card-success modal-add-card-done-msg">{addCardResult}</p>
            </ModalBodyPanel>
            <div className="edit-card-panel-actions">
              <button type="button" className="btn btn-save" onClick={cancelAddCard}>
                Done
              </button>
            </div>
          </>
        )}
      </Modal>

      <Modal
        open={addingExpense || editingExpenseId !== null}
        onClose={closeExpenseModal}
        title={editingExpenseId ? 'Edit expense' : 'Add fixed expense'}
      >
        <ModalBodyPanel>
          <div className="edit-card-panel-fields">
            <label className="edit-card-field">
              <span className="edit-card-field-label">Name</span>
              <input
                type="text"
                className="household-input"
                placeholder="e.g. Rent, Hydro, Insurance"
                value={expenseLabel}
                onChange={(e) => setExpenseLabel(e.target.value)}
              />
            </label>
            <label className="edit-card-field">
              <span className="edit-card-field-label">Monthly amount</span>
              <input
                type="number"
                className="household-input"
                placeholder="0.00"
                min="0"
                step="0.01"
                value={expenseAmount}
                onChange={(e) => setExpenseAmount(e.target.value)}
              />
            </label>
            {expenseAmountChanged && (
              <fieldset className="expense-change">
                <legend className="edit-card-field-label">What happened?</legend>
                <label className="expense-choice">
                  <input type="radio" name="expense-change" checked={expenseChangeKind === 'from'} onChange={() => setExpenseChangeKind('from')} />
                  <span>The amount changed</span>
                </label>
                {expenseChangeKind === 'from' && (
                  <div className="expense-choice-detail">
                    <span className="edit-card-field-label">New amount starts</span>
                    <MonthInput label="New amount starts" value={expenseChangeFrom} onChange={setExpenseChangeFrom} />
                    <span className="edit-card-field-hint">Months before that stay at ${expenseSavedAmount!.toLocaleString('en-CA', { minimumFractionDigits: 2 })}.</span>
                  </div>
                )}
                <label className="expense-choice">
                  <input type="radio" name="expense-change" checked={expenseChangeKind === 'fix'} onChange={() => setExpenseChangeKind('fix')} />
                  <span>I entered it wrong</span>
                </label>
              </fieldset>
            )}
            <label className="edit-card-field">
              <span className="edit-card-field-label">Category</span>
              <FilterSelect
                className="filter-pill mapping-category-select"
                value={expenseCategory}
                onChange={setExpenseCategory}
                options={categorySelectOptions}
              />
            </label>
            {!editingExpenseId && (
              <div className="edit-card-field">
                <span className="edit-card-field-label">First payment</span>
                <MonthInput label="First payment" value={expenseStartDate} onChange={setExpenseStartDate} />
              </div>
            )}
            <div className="expense-paid-off">
              <label className="expense-choice">
                <input type="checkbox" checked={expensePaidOff} onChange={(e) => setExpensePaidOff(e.target.checked)} />
                <span>Paid off or cancelled</span>
              </label>
              {expensePaidOff && (
                <div className="expense-choice-detail">
                  <span className="edit-card-field-label">Last payment</span>
                  <MonthInput label="Last payment" value={expenseLastMonth} onChange={setExpenseLastMonth} />
                  <span className="edit-card-field-hint">Earlier months keep what you paid. Nothing is counted after this.</span>
                </div>
              )}
            </div>
            <details className="expense-history" key={editingExpenseId ?? 'new'}>
              <summary>Past amounts{editingExpenseId ? ' and start date' : ''}</summary>
              <div className="expense-history-body">
                {editingExpenseId && (
                  <div className="edit-card-field">
                    <span className="edit-card-field-label">
                      ${(expenseSavedAmount ?? 0).toLocaleString('en-CA', { minimumFractionDigits: 2 })} started
                    </span>
                    <MonthInput label="Month this amount started" value={expenseStartDate} onChange={setExpenseStartDate} />
                  </div>
                )}
                {expenseEarlier.length > 0 && (
                  <div className="income-earlier-list">
                    <span className="edit-card-field-label">Earlier amounts</span>
                    {expenseEarlier.map((e, i) => (
                      <div key={i} className="income-earlier-row">
                        <label className="edit-card-field">
                          <span className="sr-only">Monthly amount before</span>
                          <input
                            type="number"
                            className="household-input"
                            placeholder="Monthly amount"
                            min="0"
                            step="0.01"
                            value={e.amount}
                            onChange={(ev) => setExpenseEarlier((xs) => xs.map((x, j) => (j === i ? { ...x, amount: ev.target.value } : x)))}
                          />
                        </label>
                        <label className="edit-card-field">
                          <span className="income-earlier-until">from</span>
                          <MonthInput
                            label="Month this amount started"
                            value={e.from}
                            onChange={(v) => setExpenseEarlier((xs) => xs.map((x, j) => (j === i ? { ...x, from: v } : x)))}
                          />
                        </label>
                        <button
                          type="button"
                          className="income-earlier-remove"
                          aria-label="Remove this earlier amount"
                          title="Remove"
                          onClick={() => setExpenseEarlier((xs) => xs.filter((_, j) => j !== i))}
                        >
                          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  className="btn btn-xs income-earlier-add"
                  onClick={() => setExpenseEarlier((xs) => [...xs, { amount: '', from: '' }])}
                >
                  Add an earlier amount
                </button>
              </div>
            </details>
          </div>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          <button type="button" className="btn" onClick={closeExpenseModal}>Cancel</button>
          <button type="button" className="btn btn-save" onClick={() => void saveExpense()}>
            {editingExpenseId ? 'Save changes' : 'Add expense'}
          </button>
        </div>
        {expenseError && (
          <p className="login-error household-inline-error edit-card-panel-error">{expenseError}</p>
        )}
      </Modal>

      <Modal
        open={addingBudget || editingBudgetId !== null}
        onClose={() => { setAddingBudget(false); setEditingBudgetId(null); }}
        title={editingBudgetId ? 'Edit budget' : 'Add budget'}
        description="Set a monthly spending limit for a category."
      >
        <ModalBodyPanel>
          <div className="edit-card-panel-fields">
            {!editingBudgetId && (
              <label className="edit-card-field">
                <span className="edit-card-field-label">Category</span>
                <select
                  className="household-input"
                  value={budgetCategory}
                  onChange={(e) => setBudgetCategory(e.target.value)}
                  style={{ marginBottom: 0 }}
                >
                  <option value="">Select category...</option>
                  {allCategories()
                    .filter((c) => c !== 'Payment' && !budgetGoals.some((bg) => bg.category === c))
                    .map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                </select>
              </label>
            )}
            <label className="edit-card-field">
              <span className="edit-card-field-label">Monthly limit</span>
              <input
                type="number"
                className="household-input"
                placeholder="0.00"
                value={budgetAmount}
                onChange={(e) => setBudgetAmount(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void saveBudget();
                  }
                }}
                min="0"
                step="0.01"
                style={{ marginBottom: 0 }}
                autoFocus={!!editingBudgetId}
              />
            </label>
          </div>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          <button type="button" className="btn" onClick={() => { setAddingBudget(false); setEditingBudgetId(null); }}>
            Cancel
          </button>
          <button type="button" className="btn btn-save" onClick={() => void saveBudget()}>
            {editingBudgetId ? 'Save changes' : 'Add budget'}
          </button>
        </div>
        {budgetError && (
          <p className="login-error household-inline-error edit-card-panel-error">{budgetError}</p>
        )}
      </Modal>

      <Modal
        open={addingIncome || editingIncomeId !== null}
        onClose={closeIncomeModal}
        title={editingIncomeId ? 'Edit income' : 'Add income source'}
        description="Monthly take-home income for this person. Add earlier amounts after a raise, so yearly totals use what was earned each month."
      >
        <ModalBodyPanel>
          <div className="edit-card-panel-fields">
            <label className="edit-card-field">
              <span className="edit-card-field-label">Person</span>
              <input
                type="text"
                className="household-input"
                placeholder="e.g. Alex, Sam"
                value={incomePerson}
                onChange={(e) => setIncomePerson(e.target.value)}
              />
            </label>
            <label className="edit-card-field">
              <span className="edit-card-field-label">Monthly amount</span>
              <input
                type="number"
                className="household-input"
                placeholder="0.00"
                min="0"
                step="0.01"
                value={incomeAmount}
                onChange={(e) => setIncomeAmount(e.target.value)}
              />
            </label>
            {incomeEarlier.length > 0 && (
              <div className="income-earlier-list">
                <span className="edit-card-field-label">Earlier amounts</span>
                {incomeEarlier.map((e, i) => (
                  <div key={i} className="income-earlier-row">
                    <label className="edit-card-field">
                      <span className="sr-only">Monthly amount before</span>
                      <input
                        type="number"
                        className="household-input"
                        placeholder="Monthly amount"
                        min="0"
                        step="0.01"
                        value={e.amount}
                        onChange={(ev) => setIncomeEarlier((xs) => xs.map((x, j) => (j === i ? { ...x, amount: ev.target.value } : x)))}
                      />
                    </label>
                    <label className="edit-card-field">
                      <span className="income-earlier-until">until</span>
                      <MonthInput
                        label="Last month at this amount"
                        value={e.until}
                        onChange={(v) => setIncomeEarlier((xs) => xs.map((x, j) => (j === i ? { ...x, until: v } : x)))}
                      />
                    </label>
                    <button
                      type="button"
                      className="income-earlier-remove"
                      aria-label="Remove this earlier amount"
                      title="Remove"
                      onClick={() => setIncomeEarlier((xs) => xs.filter((_, j) => j !== i))}
                    >
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                    </button>
                  </div>
                ))}
              </div>
            )}
            <button
              type="button"
              className="btn btn-xs income-earlier-add"
              onClick={() => setIncomeEarlier((xs) => [...xs, { amount: '', until: '' }])}
            >
              Add an earlier amount
            </button>
          </div>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          <button type="button" className="btn" onClick={closeIncomeModal}>Cancel</button>
          <button type="button" className="btn btn-save" onClick={() => void saveIncome()}>
            {editingIncomeId ? 'Save changes' : 'Add income'}
          </button>
        </div>
        {incomeError && (
          <p className="login-error household-inline-error edit-card-panel-error">{incomeError}</p>
        )}
      </Modal>

      <Modal
        open={editingCardId !== null}
        onClose={cancelEditCard}
        title="Editing this card"
        description="Re-upload statements after changing parser settings for them to take effect."
      >
        <ModalBodyPanel>
          <div className="edit-card-panel-fields">
            <label className="edit-card-field">
              <span className="edit-card-field-label">Card</span>
              <input
                type="text"
                className="household-input"
                value={editCardLabel}
                onChange={(e) => setEditCardLabel(e.target.value)}
              />
            </label>
            <label className="edit-card-field">
              <span className="edit-card-field-label">Bank</span>
              <input
                type="text"
                className="household-input"
                value={editBankName}
                onChange={(e) => setEditBankName(e.target.value)}
              />
            </label>
            <label className="edit-card-field">
              <span className="edit-card-field-label">Cardholders</span>
              <input
                type="text"
                className="household-input"
                placeholder="Comma-separated names, e.g. Alex Morgan, Sam Lee"
                value={editCardholders}
                onChange={(e) => setEditCardholders(e.target.value)}
              />
            </label>
            <label className="edit-card-field">
              <span className="edit-card-field-label">Statement patterns</span>
              <input
                type="text"
                className="household-input"
                placeholder="Exact text from PDF, e.g. MR ALEX MORGAN, MS SAM LEE"
                value={editCardholderPatterns}
                onChange={(e) => setEditCardholderPatterns(e.target.value)}
              />
              <span className="edit-card-field-hint">The exact names as printed on the statement, used to split transactions by cardholder.</span>
            </label>
            <label className="joint-card-toggle">
              <input
                type="checkbox"
                checked={editHasSections}
                onChange={(e) => setEditHasSections(e.target.checked)}
              />
              <span>Statement has separate sections per cardholder</span>
            </label>
          </div>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          <button type="button" className="btn" onClick={cancelEditCard}>
            Cancel
          </button>
          <button type="button" className="btn btn-save" onClick={() => void saveEditCard()}>
            Save changes
          </button>
        </div>
        {editCardError && (
          <p className="login-error household-inline-error edit-card-panel-error">{editCardError}</p>
        )}
      </Modal>

      <Modal
        open={deleteTarget !== null}
        onClose={() => !deleteBusy && setDeleteTarget(null)}
        title={deleteTarget ? { card: 'Remove card', expense: 'Remove fixed expense', income: 'Remove income', budget: 'Remove budget', mapping: 'Remove rule' }[deleteTarget.kind] : 'Remove'}
        description="This can't be undone."
        closeOnBackdropClick={!deleteBusy}
        showCloseButton={!deleteBusy}
      >
        <ModalBodyPanel>
          <p className="modal-confirm-detail">{deleteDetailLine}</p>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          <button type="button" className="btn" disabled={deleteBusy} onClick={() => setDeleteTarget(null)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-destructive"
            disabled={deleteBusy}
            onClick={() => void confirmDelete()}
          >
            {deleteBusy ? 'Removing…' : 'Remove'}
          </button>
        </div>
      </Modal>

      <Modal
        open={editingMappingId !== null}
        onClose={cancelEditMapping}
        title="Edit rule"
        description="Pattern is saved lowercase; descriptions match if they include this text."
      >
        <ModalBodyPanel>
          <div className="edit-card-panel-fields">
            <label className="edit-card-field">
              <span className="edit-card-field-label">Merchant pattern</span>
              <input
                type="text"
                className="household-input"
                value={editMappingPattern}
                onChange={(e) => setEditMappingPattern(e.target.value)}
              />
            </label>
            <label className="edit-card-field">
              <span className="edit-card-field-label">Category</span>
              <FilterSelect
                className="filter-pill mapping-category-select"
                value={editMappingCategory}
                onChange={setEditMappingCategory}
                options={categorySelectOptions}
              />
            </label>
          </div>
        </ModalBodyPanel>
        <div className="edit-card-panel-actions">
          <button type="button" className="btn" onClick={cancelEditMapping}>
            Cancel
          </button>
          <button type="button" className="btn btn-save" onClick={() => void saveEditMapping()}>
            Save changes
          </button>
        </div>
        {editMappingError && (
          <p className="login-error household-inline-error edit-card-panel-error">{editMappingError}</p>
        )}
      </Modal>

      <Modal
        open={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        title="Delete account"
        description="This action cannot be undone. All your data will be permanently deleted."
      >
        <ModalBodyPanel>
          <p style={{ margin: '0 0 16px', fontSize: 14, color: 'var(--text-muted)' }}>
            Are you sure you want to delete your account? This will permanently remove all your household data, statements, transactions, and settings.
          </p>
          {memberCount > 1 && (
            <p style={{ margin: '0 0 16px', fontSize: 14, color: 'var(--red)', fontWeight: 600 }}>
              Warning: Your household has {memberCount} members. Deleting will remove all shared data for everyone in the household.
            </p>
          )}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-xs" onClick={() => setShowDeleteConfirm(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-xs btn-destructive"
              onClick={() => {
                setShowDeleteConfirm(false);
                onDeleteAccount();
              }}
            >
              Delete account
            </button>
          </div>
        </ModalBodyPanel>
      </Modal>

      {codeCopied && <div className="toast">Invite code copied to clipboard</div>}
    </div>
  );
}
