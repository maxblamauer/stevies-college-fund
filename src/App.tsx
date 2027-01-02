import { useState, useEffect, useRef, useMemo, useCallback, Suspense } from 'react';
import { lazyScreen } from './lib/lazyScreen';
import { BlurContext } from './hooks/useBlurAmounts';
import { useDialogs } from './components/ui/dialogContext';
import { onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { doc, getDoc, deleteDoc, collection, getDocs, query, where, writeBatch, updateDoc, arrayUnion, arrayRemove, type DocumentReference } from 'firebase/firestore';
import { auth, db, forgetThisDevice, signOutAndForget } from './firebase';
import { withTimeout } from './lib/withTimeout';
import type { CustomCategory, TxnFocus } from './types';
import { setCustomCategories } from './lib/categoryGroups';
import { LayoutDashboard, ReceiptText, Upload as UploadIcon } from 'lucide-react';
import { StevieLoader } from './components/ui/StevieLoader';
import { useTheme } from './hooks/useTheme';
import { AccountMenu } from './components/AccountMenu';
import { PageMenu } from './components/PageMenu';
import { useMediaQuery } from './hooks/useMediaQuery';
import { forgetPendingInvite, pendingInvite } from './lib/invites';
import { asRole, canSetUp, roleOf, type MemberRole } from './lib/roles';
import { TransactionList } from './features/transactions/TransactionList';
import { Dashboard } from './features/dashboard/Dashboard';
import { ReviewSheet } from './features/transactions/ReviewSheet';
import { AddPurchase } from './features/transactions/AddPurchase';
import { useToReview } from './hooks/useToReview';
import { useIncomeReminder } from './hooks/useIncomeReminder';

import { Login } from './features/onboarding/Login';
import { HouseholdSetup } from './features/onboarding/HouseholdSetup';
import { asMonthBasis, availableStatementYears, spendingYear, type MonthBasis, type StatementDates } from './lib/spendingMonth';
import stevieMoodGood from './assets/stevie-mood-happy.png';
import './styles/index.css';

const APP_BRAND_NAME = 'Stevies College Fund';

// Loaded the first time they're opened, so the dashboard (and phones) start faster: these bring the PDF reader
const StatementsPage = lazyScreen(() => import('./features/statements/StatementsPage').then((m) => m.StatementsPage));
const SettingsPage = lazyScreen(() => import('./features/settings/SettingsPage').then((m) => m.SettingsPage));
const OnboardingMappingSetup = lazyScreen(() => import('./features/onboarding/OnboardingMappingSetup').then((m) => m.OnboardingMappingSetup));
const screenLoading = <div className="auth-loading"><StevieLoader /></div>;

type Tab = 'dashboard' | 'transactions' | 'upload' | 'settings';

/** The sections you work in. Settings is the gear in the header, on every screen size. */
const TABS: { id: Exclude<Tab, 'settings'>; label: string; Icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Dashboard', Icon: LayoutDashboard },
  { id: 'transactions', label: 'Transactions', Icon: ReceiptText },
  { id: 'upload', label: 'Statements', Icon: UploadIcon },
];

function App() {
  const [user, setUser] = useState<User | null>(null);
  const phone = useMediaQuery('(max-width: 640px)');
  const [authLoading, setAuthLoading] = useState(true);
  const [householdError, setHouseholdError] = useState(false);
  const [txnFocus, setTxnFocus] = useState<TxnFocus | null>(null);
  const [customCats, setCustomCats] = useState<CustomCategory[]>([]);
  // Where the dashboard was scrolled when a chart click opened Transactions, so Back can return there
  const [returnTo, setReturnTo] = useState<number | null>(null);
  const [restoreScroll, setRestoreScroll] = useState<number | null>(null);
  const [slowStart, setSlowStart] = useState(false);
  const [householdId, setHouseholdId] = useState<string | null>(null);
  const [householdName, setHouseholdName] = useState('');
  /** Who can invite, remove people and delete the household: ownerId once handed on, else the creator */
  const [ownerId, setOwnerId] = useState('');
  /** Your role on your membership; the owner is the owner whatever it says */
  const [myRole, setMyRole] = useState<MemberRole>('member');
  /** Shown on the welcome screen once, e.g. after the owner removed you */
  const [setupNotice, setSetupNotice] = useState('');
  // Loading until the signed-in person's household has been looked up, so the welcome screen (no household)
  // never shows for a moment to someone who has one
  const [householdLoading, setHouseholdLoading] = useState(true);
  // A link to #settings/<group> opens that part of Settings
  const dialogs = useDialogs();
  const [activeTab, setActiveTab] = useState<Tab>(() => (window.location.hash.startsWith('#settings') ? 'settings' : 'dashboard'));
  const [refreshKey, setRefreshKey] = useState(0);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [selectedStatement, setSelectedStatement] = useState('');
  // null = user hasn't picked a year this session → default to the current year
  const [yearChoice, setYearChoice] = useState<string | null>(() => {
    try { return sessionStorage.getItem('selectedYear'); } catch { return null; }
  });
  const [statementDates, setStatementDates] = useState<StatementDates[]>([]);
  const [closedYears, setClosedYears] = useState<string[]>([]);
  // Household-wide: group statements by the month money was spent, or the month the bill is paid
  const [monthBasis, setMonthBasisState] = useState<MonthBasis>('spent');
  const [cardholder, setCardholder] = useState('');
  const [selectedCard, setSelectedCard] = useState('');
  const [blurAmounts, setBlurAmounts] = useState(() => localStorage.getItem('blurAmounts') === 'true');
  const [excludeReimbursed, setExcludeReimbursed] = useState(() => localStorage.getItem('excludeReimbursed') === 'true');
  const { theme } = useTheme();
  // Purchases to confirm: a count on the Transactions tab, and the one-at-a-time review window
  const toReview = useToReview(householdId, closedYears, monthBasis, refreshKey);
  const [reviewing, setReviewing] = useState<{ statementId?: string } | null>(null);
  // A card but no pay yet: a quiet dot on the avatar, Settings and Income until it's added
  const needsIncome = useIncomeReminder(householdId, !!user && canSetUp(roleOf(user.uid, ownerId, myRole)));
  const [adding, setAdding] = useState(false);

  const availableYears = useMemo(
    () => availableStatementYears(statementDates, monthBasis),
    [statementDates, monthBasis],
  );
  const currentYear = String(new Date().getFullYear());
  const defaultYear = availableYears.includes(currentYear) ? currentYear : (availableYears[0] ?? '');
  const selectedYear =
    yearChoice !== null && (yearChoice === '' || availableYears.includes(yearChoice)) ? yearChoice : defaultYear;

  const changeYear = useCallback((year: string) => {
    setYearChoice(year);
    setSelectedStatement('');
    try { sessionStorage.setItem('selectedYear', year); } catch { /* ignore */ }
  }, []);

  // On <body>, so windows (drawn outside the page) blur too
  useEffect(() => {
    document.body.classList.toggle('blur-amounts', blurAmounts);
    return () => document.body.classList.remove('blur-amounts');
  }, [blurAmounts]);

  const toggleBlurAmounts = (v: boolean) => {
    setBlurAmounts(v);
    localStorage.setItem('blurAmounts', String(v));
  };
  const toggleExcludeReimbursed = (v: boolean) => {
    setExcludeReimbursed(v);
    localStorage.setItem('excludeReimbursed', String(v));
  };
  const authUidRef = useRef<string | null>(null);
  const [showMappingOnboarding, setShowMappingOnboarding] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      const uid = firebaseUser?.uid ?? null;
      if (authUidRef.current !== uid) {
        authUidRef.current = uid;
      }
      setUser(firebaseUser);
      // Set together with the user, so there's no screen between signing in and looking up the household
      if (firebaseUser) setHouseholdLoading(true);
      setAuthLoading(false);
      if (!firebaseUser) {
        setHouseholdId(null);
        setHouseholdName('');
        setOwnerId('');
        setMyRole('member');
        setSetupNotice('');
        setShowMappingOnboarding(false);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    document.title = APP_BRAND_NAME;
  }, []);

  // Safari sometimes never finishes restoring the sign-in; after 10s offer a reload instead of a blank wait
  useEffect(() => {
    if (!authLoading) return;
    const t = setTimeout(() => setSlowStart(true), 10000);
    return () => clearTimeout(t);
  }, [authLoading]);

  const loadHousehold = useCallback(async () => {
    if (!user) return;
    setHouseholdLoading(true);
    setHouseholdError(false);
    try {
      const userDoc = await withTimeout(getDoc(doc(db, 'users', user.uid)));
      if (userDoc.exists()) {
        const data = userDoc.data();
        // Load household info. Refused means you're no longer in it (the owner removed you, or it was
        // deleted): forget it and go back to the welcome screen
        let householdDoc;
        try {
          householdDoc = await withTimeout(getDoc(doc(db, 'households', data.householdId)));
        } catch (err) {
          if ((err as { code?: string } | null)?.code !== 'permission-denied') throw err;
          await deleteDoc(doc(db, 'users', user.uid)).catch(() => undefined);
          setHouseholdId(null);
          setSetupNotice('You’re no longer in your household. To join it again, ask its owner for a new invite.');
          return;
        }
        setHouseholdId(data.householdId);
        const me = await getDoc(doc(db, 'households', data.householdId, 'members', user.uid)).catch(() => null);
        setMyRole(asRole(me?.get('role')));
        if (pendingInvite()) {
          forgetPendingInvite();
          dialogs.notify('You’re already in a household. Leave it in Settings › People & account to join another.');
        }
        if (householdDoc.exists()) {
          const hData = householdDoc.data();
          setHouseholdName(
            typeof hData.name === 'string' && hData.name.trim() ? hData.name.trim() : 'Household',
          );
          setOwnerId(typeof hData.ownerId === 'string' ? hData.ownerId : hData.createdBy);
          setMonthBasisState(asMonthBasis(hData.monthBasis));
          setClosedYears(Array.isArray(hData.closedYears) ? hData.closedYears.filter((y: unknown) => typeof y === 'string') : []);
          setCustomCats(Array.isArray(hData.customCategories)
            ? hData.customCategories.filter((c: unknown): c is CustomCategory => !!c && typeof (c as CustomCategory).name === 'string')
                .map((c: CustomCategory) => ({ name: c.name, parent: typeof c.parent === 'string' ? c.parent : null }))
            : []);
          // Resume onboarding if the household creator hasn't completed it yet
          if (!hData.onboardingComplete && hData.createdBy === user.uid) {
            // Check if card profiles already exist (household set up before this flag existed)
            const cardProfilesSnap = await getDocs(collection(db, 'households', data.householdId, 'cardProfiles'));
            if (cardProfilesSnap.empty) {
              setShowMappingOnboarding(true);
            }
          }
        } else {
          setHouseholdName('Household');
        }
      } else {
        setHouseholdId(null);
        setHouseholdName('');
      }
    } catch (err) {
      // A dropped connection is not "no household": show a retry instead of the setup screen
      console.error('Failed to load household:', err);
      setHouseholdError(true);
    } finally {
      setHouseholdLoading(false);
    }
  }, [user, dialogs]);

  // Load household info when someone signs in (or switches account)
  useEffect(() => {
    if (!user) return;
    loadHousehold();
  }, [user, loadHousehold]);

  const refresh = () => setRefreshKey((k) => k + 1);

  // Statement dates drive the year picker in the filter bar
  useEffect(() => {
    if (!householdId) return;
    getDocs(collection(db, 'households', householdId, 'statements'))
      .then((snap) => {
        setStatementDates(
          snap.docs
            .map((d) => d.data())
            .filter((d) => typeof d.statementDate === 'string' && d.status !== 'in-progress')
            .map((d) => ({
              statementDate: d.statementDate as string,
              periodStart: typeof d.periodStart === 'string' ? d.periodStart : undefined,
              periodEnd: typeof d.periodEnd === 'string' ? d.periodEnd : undefined,
            })),
        );
      })
      .catch((err) => console.error('Failed to load statement years:', err));
  }, [householdId, refreshKey]);

  const setYearClosed = async (year: string, closed: boolean) => {
    if (!householdId) return;
    await updateDoc(doc(db, 'households', householdId), {
      closedYears: closed ? arrayUnion(year) : arrayRemove(year),
    });
    setClosedYears((prev) => (closed ? Array.from(new Set([...prev, year])) : prev.filter((y) => y !== year)));
  };

  const setMonthBasis = async (basis: MonthBasis) => {
    if (!householdId) return;
    const previous = monthBasis;
    setMonthBasisState(basis);
    setSelectedStatement('');
    try {
      await updateDoc(doc(db, 'households', householdId), { monthBasis: basis });
    } catch (err) {
      setMonthBasisState(previous);
      throw err;
    }
  };


  // Settings opens on the group named in the address
  const openIncomeSettings = () => {
    window.history.replaceState(null, '', '#settings/income');
    goToTab('settings');
  };

  const openCardSettings = () => {
    window.history.replaceState(null, '', '#settings/cards');
    goToTab('settings');
  };

  const goToTab = (tab: Tab) => {
    setActiveTab(tab);
    setTxnFocus(null);
    setReturnTo(null);
    if (tab !== 'transactions') setCategoryFilter('');
    window.scrollTo({ top: 0 });
  };

  // The one click rule: a thing clicked on the dashboard opens Transactions filtered to it
  const openTransactions = (focus: TxnFocus) => {
    setCategoryFilter(focus.category ?? '');
    setTxnFocus(focus.merchant || focus.date || focus.statement || focus.unconfirmed ? focus : null);
    setReturnTo(window.scrollY);
    setActiveTab('transactions');
    window.scrollTo({ top: 0 });
  };

  const backToDashboard = () => {
    setRestoreScroll(returnTo);
    setReturnTo(null);
    setTxnFocus(null);
    setCategoryFilter('');
    setActiveTab('dashboard');
  };

  const navigateToCategory = (category: string) => {
    setReturnTo(window.scrollY);
    setCategoryFilter(category);
    setActiveTab('transactions');
    window.scrollTo({ top: 0 });
  };

  const handleLogout = async () => {
    await signOutAndForget();
  };

  /** Deletes many documents, 500 to a batch (Firestore's limit) */
  const deleteAll = async (refs: DocumentReference[]) => {
    for (let i = 0; i < refs.length; i += 500) {
      const batch = writeBatch(db);
      refs.slice(i, i + 500).forEach((r) => batch.delete(r));
      await batch.commit();
    }
  };

  /** Leaves the household: only your own access goes; its data stays for everyone else */
  const leaveHousehold = async (uid: string) => {
    if (!householdId) return;
    await deleteDoc(doc(db, 'households', householdId, 'members', uid));
    await deleteDoc(doc(db, 'users', uid));
  };

  const handleLeaveHousehold = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    try {
      await leaveHousehold(currentUser.uid);
      setHouseholdId(null);
      setHouseholdName('');
      setSetupNotice('You’ve left the household. Its data is still there for the others.');
      setActiveTab('dashboard');
    } catch (err) {
      console.error('Leave household error:', err);
      dialogs.notify('Couldn’t leave the household. Try again.');
    }
  };

  /** Deletes the household and everything in it (the owner or an admin). Order matters for the security
   *  rules: invites and data while you can still manage it, then the household, then everyone's membership,
   *  yours last */
  const deleteHouseholdData = async (uid: string) => {
    if (!householdId) return;
    const invites = await getDocs(query(collection(db, 'householdInvites'), where('householdId', '==', householdId)));
    await deleteAll(invites.docs.map((d) => d.ref));
    const subcollections = ['transactions', 'statements', 'categoryMappings', 'cardProfiles', 'fixedExpenses', 'incomeSources', 'budgetGoals', 'alertEmails', 'usage'];
    for (const sub of subcollections) {
      const snap = await getDocs(collection(db, 'households', householdId, sub));
      await deleteAll(snap.docs.map((d) => d.ref));
    }
    const members = await getDocs(collection(db, 'households', householdId, 'members'));
    await deleteDoc(doc(db, 'households', householdId));
    await deleteAll(members.docs.filter((d) => d.id !== uid).map((d) => d.ref));
    await deleteDoc(doc(db, 'households', householdId, 'members', uid));
    await deleteDoc(doc(db, 'users', uid));
  };

  const handleDeleteHousehold = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    try {
      await deleteHouseholdData(currentUser.uid);
      setHouseholdId(null);
      setHouseholdName('');
      setSetupNotice('The household has been deleted, with all its data.');
      setActiveTab('dashboard');
    } catch (err) {
      console.error('Delete household error:', err);
      dialogs.notify('Couldn’t delete the household. Try again.');
    }
  };

  const handleDeleteAccount = async () => {
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) return;

      if (householdId && ownerId !== currentUser.uid) {
        // Not the owner: leave, so the household's data stays for everyone else
        await leaveHousehold(currentUser.uid);
      } else if (householdId) {
        // The owner: the household goes, with everything in it
        await deleteHouseholdData(currentUser.uid);
      }

      // Delete the Firebase Auth user (must be last)
      await currentUser.delete();
      await forgetThisDevice();
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'auth/requires-recent-login') {
        dialogs.notify('For security, sign out and back in, then try again.');
      } else {
        dialogs.notify('Couldn’t delete your account. Try again.');
        console.error('Delete account error:', err);
      }
    }
  };

  const stevieStatHighlight: 'good' | 'bad' | null = null;

  // The household's own categories, installed before any child renders so every category list includes them
  setCustomCategories(customCats);

  if (authLoading) {
    return (
      <div className="app">
        <div className="auth-loading load-error">
          <StevieLoader />
          {slowStart && (
            <>
              <p>This is taking longer than usual.</p>
              <button type="button" className="btn btn-save" onClick={() => window.location.reload()}>Reload</button>
            </>
          )}
        </div>
      </div>
    );
  }

  if (!user) {
    return <Login />;
  }

  if (householdLoading) {
    return <div className="app"><div className="auth-loading"><StevieLoader /></div></div>;
  }

  if (householdError) {
    return (
      <div className="app">
        <div className="auth-loading load-error" role="alert">
          <p>Couldn't load your household. Check your connection and try again.</p>
          <button type="button" className="btn btn-save" onClick={loadHousehold}>Try again</button>
        </div>
      </div>
    );
  }

  if (!householdId) {
    return (
      <HouseholdSetup
        uid={user.uid}
        userName={user.displayName || ''}
        userEmail={user.email || ''}
        notice={setupNotice}
        onComplete={(justCreated?: boolean) => {
          setSetupNotice('');
          if (justCreated) setShowMappingOnboarding(true);
          loadHousehold();
        }}
      />
    );
  }

  if (showMappingOnboarding && householdId) {
    return (
      <Suspense fallback={<div className="app">{screenLoading}</div>}>
        <OnboardingMappingSetup
          householdId={householdId}
          onComplete={() => setShowMappingOnboarding(false)}
        />
      </Suspense>
    );
  }

  const brand = (
    <>
      <div className="stevie-mood-anchor">
        <div className="stevie-mood-btn stevie-mood-btn--good">
          <div className="stevie-logo-clip stevie-logo-clip-sm" aria-hidden>
            <img src={stevieMoodGood} alt="" />
          </div>
        </div>
      </div>
      <h1>{householdName}</h1>
    </>
  );

  return (
    <div className="app">
      <header className="app-header">
        {/* Stevie and the household's name. On phones a tap goes to the Dashboard, like a site's logo; wide
            screens have the Dashboard tab beside it, so there it's just the name */}
        {phone ? (
          <a
            className="app-header-brand app-home"
            href={window.location.pathname}
            aria-label={`${householdName}: Dashboard`}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              goToTab('dashboard');
              window.scrollTo({ top: 0 });
            }}
          >
            {brand}
          </a>
        ) : (
          <div className="app-header-brand">{brand}</div>
        )}
        {/* Phones: the page you're on, opening the list of pages (wide screens have the tabs below) */}
        <PageMenu
          currentId={activeTab}
          currentLabel={activeTab === 'settings' ? 'Settings' : TABS.find((t) => t.id === activeTab)?.label ?? 'Dashboard'}
          pages={TABS.map(({ id, label, Icon }) => ({
            id, label, Icon,
            badge: id === 'transactions' ? toReview.items.length : undefined,
            onSelect: () => goToTab(id),
          }))}
        />
        <nav className="tabs" aria-label="Sections">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              className={`tab ${activeTab === id ? 'active' : ''}`}
              aria-current={activeTab === id ? 'page' : undefined}
              onClick={() => goToTab(id)}
            >
              {label}
              {id === 'transactions' && toReview.items.length > 0 && (
                <span className="tab-badge" aria-label={`, ${toReview.items.length} to review`}>{toReview.items.length}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="header-actions">
          <AccountMenu
            name={user.displayName || 'You'}
            email={user.email}
            blurAmounts={blurAmounts}
            onBlurAmounts={toggleBlurAmounts}
            inSettings={activeTab === 'settings'}
            onSettings={() => goToTab('settings')}
            onSignOut={handleLogout}
            photoURL={user.photoURL}
            nudge={needsIncome ? 'Add your pay' : undefined}
          />
        </div>
      </header>
      <BlurContext.Provider value={blurAmounts}>
      <main className="app-main">
        {activeTab === 'dashboard' && (
          <Dashboard
            key={refreshKey}
            onCategoryClick={navigateToCategory}
            onOpenTransactions={openTransactions}
            restoreScroll={restoreScroll}
            onScrollRestored={() => setRestoreScroll(null)}
            onUploadStatement={() => goToTab('upload')}
            onReview={(statementId) => setReviewing({ statementId })}
            onEditPlan={openIncomeSettings}
            onSetUpCard={openCardSettings}
            theme={theme}
            householdId={householdId}
            selectedStatement={selectedStatement}
            onStatementChange={setSelectedStatement}
            selectedYear={selectedYear}
            availableYears={availableYears}
            onYearChange={changeYear}
            closedYears={closedYears}
            cardholder={cardholder}
            onCardholderChange={setCardholder}
            selectedCard={selectedCard}
            onCardChange={setSelectedCard}
            stevieStatHighlight={stevieStatHighlight}
            excludeReimbursed={excludeReimbursed}
            onIncludeReimbursed={() => toggleExcludeReimbursed(false)}
            monthBasis={monthBasis}
          />
        )}
        {activeTab === 'transactions' && (
          <TransactionList
            key={`${householdId}-${categoryFilter || 'all'}-${txnFocus?.merchant?.name ?? ''}-${txnFocus?.date ?? ''}-${txnFocus?.statement ?? ''}-${txnFocus?.unconfirmed ? 'review' : ''}`}
            onUpdate={refresh}
            initialCategory={categoryFilter}
            initialMerchant={txnFocus?.merchant}
            initialDate={txnFocus?.date}
            initialUnconfirmed={txnFocus?.unconfirmed}
            onBack={backToDashboard}
            phoneOnlyBack={returnTo === null}
            initialStatement={txnFocus?.statement ?? selectedStatement}
            initialCardholder={cardholder}
            initialCard={selectedCard}
            selectedYear={selectedYear}
            closedYears={closedYears}
            availableYears={availableYears}
            onYearChange={changeYear}
            onCardChange={setSelectedCard}
            onCardholderChange={setCardholder}
            onStatementChange={setSelectedStatement}
            onReview={(statementId) => setReviewing({ statementId })}
            reloadSignal={refreshKey}
            onAdd={() => setAdding(true)}
            onOpenStatements={() => goToTab('upload')}
            onSetUpCard={canSetUp(roleOf(user.uid, ownerId, myRole)) ? openCardSettings : undefined}
            toReviewCount={toReview.items.length}
            householdId={householdId}
            stevieStatHighlight={stevieStatHighlight}
            excludeReimbursed={excludeReimbursed}
            onIncludeReimbursed={() => toggleExcludeReimbursed(false)}
            monthBasis={monthBasis}
          />
        )}
        <Suspense fallback={screenLoading}>
        {activeTab === 'upload' && (
          <StatementsPage
            onSetUpCard={canSetUp(roleOf(user.uid, ownerId, myRole)) ? openCardSettings : undefined}
            onUploaded={async (newStatementId) => {
              refresh();
              if (newStatementId) {
                // Jump to the year the new statement belongs to so it's visible
                try {
                  const snap = await getDoc(doc(db, 'households', householdId, 'statements', newStatementId));
                  const data = snap.data();
                  if (data && typeof data.statementDate === 'string') changeYear(spendingYear(data as StatementDates, monthBasis));
                } catch { /* ignore */ }
                setSelectedStatement(newStatementId);
                setCategoryFilter('');
              }
              setActiveTab('transactions');
            }}
            householdId={householdId}
            closedYears={closedYears}
            selectedYear={selectedYear}
            monthBasis={monthBasis}
            onBack={() => goToTab('dashboard')}
          />
        )}
        {activeTab === 'settings' && (
          <SettingsPage
            key={refreshKey}
            householdId={householdId}
            excludeReimbursed={excludeReimbursed}
            onExcludeReimbursedChange={toggleExcludeReimbursed}
            availableYears={availableYears}
            closedYears={closedYears}
            onYearClosedChange={setYearClosed}
            monthBasis={monthBasis}
            onMonthBasisChange={setMonthBasis}
            householdName={householdName}
            customCategories={customCats}
            onCustomCategoriesChange={setCustomCats}
            userId={user.uid}
            userEmail={user.email || ''}
            ownerId={ownerId}
            role={roleOf(user.uid, ownerId, myRole)}
            // Only the owner hands it on, and stays on as an admin
            onOwnerChange={(id) => { setOwnerId(id); setMyRole('admin'); }}
            onLeaveHousehold={handleLeaveHousehold}
            onDeleteHousehold={handleDeleteHousehold}
            onLogout={handleLogout}
            onDeleteAccount={handleDeleteAccount}
            userName={user.displayName || 'User'}
            onBack={() => goToTab('dashboard')}
            needsIncome={needsIncome}
          />
        )}
        </Suspense>
      </main>
      <AddPurchase
        open={adding}
        onClose={() => setAdding(false)}
        householdId={householdId}
        initialCard={selectedCard}
        onAdded={refresh}
      />
      <ReviewSheet
        open={reviewing !== null}
        onClose={() => { setReviewing(null); refresh(); }}
        householdId={householdId}
        items={toReview.items}
        cardLabels={toReview.cardLabels}
        isLocked={toReview.isLocked}
        statementId={reviewing?.statementId}
        onChanged={toReview.reload}
      />
      </BlurContext.Provider>
    </div>
  );
}

export default App;
