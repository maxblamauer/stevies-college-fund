import { useState, useEffect, useRef, useMemo, useCallback, Suspense } from 'react';
import { lazyScreen } from './lib/lazyScreen';
import { BlurContext } from './lib/blurContext';
import { useDialogs } from './components/ui/dialogContext';
import { onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { doc, getDoc, setDoc, deleteDoc, collection, getDocs, writeBatch, updateDoc, arrayUnion, arrayRemove } from 'firebase/firestore';
import { auth, db, forgetThisDevice, signOutAndForget } from './firebase';
import { withTimeout } from './lib/withTimeout';
import type { CustomCategory, TxnFocus } from './types';
import { setCustomCategories } from './lib/categoryGroups';
import { LayoutDashboard, ReceiptText, Upload as UploadIcon } from 'lucide-react';
import { StevieLoader } from './components/ui/StevieLoader';
import { useTheme } from './ThemeContext';
import { AccountMenu } from './components/AccountMenu';
import { TransactionList } from './components/TransactionList';
import { Dashboard } from './components/Dashboard';
import { ReviewSheet } from './components/ReviewSheet';
import { AddPurchase } from './components/AddPurchase';
import { useToReview } from './lib/useToReview';
import { Login } from './components/Login';
import { HouseholdSetup } from './components/HouseholdSetup';
import { asMonthBasis, availableStatementYears, spendingYear, type MonthBasis, type StatementDates } from './lib/spendingMonth';
import stevieMoodGood from './assets/stevie-mood-happy.png';
import './App.css';
import './unslop.css';
import './themes.css';
import './streamline.css';

const APP_BRAND_NAME = 'Stevies College Fund';

// Loaded the first time they're opened, so the dashboard (and phones) start faster: these bring the PDF reader
const Upload = lazyScreen(() => import('./components/Upload').then((m) => m.Upload));
const MappingsManager = lazyScreen(() => import('./components/MappingsManager').then((m) => m.MappingsManager));
const OnboardingMappingSetup = lazyScreen(() => import('./components/OnboardingMappingSetup').then((m) => m.OnboardingMappingSetup));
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
  const [inviteCode, setInviteCode] = useState('');
  const [householdLoading, setHouseholdLoading] = useState(false);
  // A link to #settings/<group> opens that part of Settings
  const dialogs = useDialogs();
  const [activeTab, setActiveTab] = useState<Tab>(() => (window.location.hash.startsWith('#settings') ? 'settings' : 'dashboard'));
  const [settingsFrom, setSettingsFrom] = useState<Exclude<Tab, 'settings'>>('dashboard');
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
  const { theme, setTheme } = useTheme();
  // Purchases to confirm: a count on the Transactions tab, and the one-at-a-time review window
  const toReview = useToReview(householdId, closedYears, monthBasis, refreshKey);
  const [reviewing, setReviewing] = useState<{ statementId?: string } | null>(null);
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
      setAuthLoading(false);
      if (!firebaseUser) {
        setHouseholdId(null);
        setHouseholdName('');
        setInviteCode('');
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
        setHouseholdId(data.householdId);
        // Load household info
        const householdDoc = await withTimeout(getDoc(doc(db, 'households', data.householdId)));
        if (householdDoc.exists()) {
          const hData = householdDoc.data();
          setHouseholdName(
            typeof hData.name === 'string' && hData.name.trim() ? hData.name.trim() : 'Household',
          );
          setInviteCode(hData.inviteCode || '');
          // Households made before invites/ existed: register the code so others can still join with it
          if (typeof hData.inviteCode === 'string' && hData.inviteCode) {
            const code = hData.inviteCode;
            getDoc(doc(db, 'invites', code))
              .then((inv) => (inv.exists() ? undefined : setDoc(doc(db, 'invites', code), { householdId: data.householdId })))
              .catch((err) => console.warn('Could not register invite code:', err));
          }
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
  }, [user]);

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

  const goToTab = (tab: Tab) => {
    // Settings' Back (phones) returns to the page it was opened from
    if (tab === 'settings' && activeTab !== 'settings') setSettingsFrom(activeTab);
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

  const handleDeleteAccount = async () => {
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) return;

      // Delete all Firestore data
      if (householdId) {
        // members last, and your own membership very last: the security rules check it for every delete before it
        const subcollections = ['transactions', 'statements', 'categoryMappings', 'cardProfiles', 'fixedExpenses', 'incomeSources', 'budgetGoals', 'members'];
        for (const sub of subcollections) {
          if (sub === 'members') {
            // Delete the invite code and the household document while still a member
            if (inviteCode) await deleteDoc(doc(db, 'invites', inviteCode)).catch(() => undefined);
            await deleteDoc(doc(db, 'households', householdId));
          }
          const snap = await getDocs(collection(db, 'households', householdId, sub));
          const docs = sub === 'members'
            ? [...snap.docs.filter((d) => d.id !== currentUser.uid), ...snap.docs.filter((d) => d.id === currentUser.uid)]
            : snap.docs;
          // Batch delete in groups of 500 (Firestore limit)
          let batch = writeBatch(db);
          let count = 0;
          for (const d of docs) {
            batch.delete(d.ref);
            count++;
            if (count >= 500) {
              await batch.commit();
              batch = writeBatch(db);
              count = 0;
            }
          }
          if (count > 0) await batch.commit();
        }

      }

      // Delete the user document
      await deleteDoc(doc(db, 'users', currentUser.uid));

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
        onComplete={(justCreated?: boolean) => {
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

  return (
    <div className="app">
      <header className="app-header">
        {/* Stevie and the household's name: back to the Dashboard, like a site's logo */}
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
          <div className="stevie-mood-anchor">
            <div className="stevie-mood-btn stevie-mood-btn--good">
              <div className="stevie-logo-clip stevie-logo-clip-sm" aria-hidden>
                <img src={stevieMoodGood} alt="" />
              </div>
            </div>
          </div>
          <h1>{householdName}</h1>
        </a>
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
          />
        </div>
      </header>
      {/* Phones: the same sections as a tab bar along the bottom, within thumb reach */}
      <nav className="tabbar" aria-label="Sections">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            className={`tabbar-item${activeTab === id ? ' is-on' : ''}`}
            aria-current={activeTab === id ? 'page' : undefined}
            onClick={() => goToTab(id)}
          >
            <span className="tabbar-icon">
              <Icon size={22} strokeWidth={activeTab === id ? 2 : 1.5} aria-hidden />
              {id === 'transactions' && toReview.items.length > 0 && (
                <span className="tab-badge" aria-label={`${toReview.items.length} to review`}>{toReview.items.length}</span>
              )}
            </span>
            <span>{label}</span>
          </button>
        ))}
      </nav>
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
            onBack={returnTo !== null ? backToDashboard : undefined}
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
          <Upload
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
          />
        )}
        {activeTab === 'settings' && (
          <MappingsManager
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
            inviteCode={inviteCode}
            theme={theme}
            onThemeChange={setTheme}
            onLogout={handleLogout}
            onDeleteAccount={handleDeleteAccount}
            userName={user.displayName || 'User'}
            backLabel={TABS.find((t) => t.id === settingsFrom)?.label ?? 'Dashboard'}
            onBack={() => goToTab(settingsFrom)}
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
