import { Suspense, useEffect, useMemo, useState } from 'react';
import { lazyScreen } from '../../lib/lazyScreen';
import { useDialogs } from '../../components/ui/dialogContext';
import { useBlurAmounts } from '../../hooks/useBlurAmounts';
import { ResponsivePie, type PieCustomLayerProps } from '@nivo/pie';
import { ResponsiveLine } from '@nivo/line';
import { ResponsiveBar } from '@nivo/bar';
import { Timestamp, collection, doc, getDoc, getDocFromCache, getDocs, getDocsFromCache, query, orderBy, updateDoc } from 'firebase/firestore';
import { withTimeout } from '../../lib/withTimeout';
import { StevieLoader } from '../../components/ui/StevieLoader';
import { db } from '../../firebase';
import { ScopeBar } from '../../components/ui/ScopeBar';
import { statementOptions } from '../../lib/statementOptions';
import { peopleOptions } from '../../lib/peopleOptions';
import { billingPeriodInclusiveDays, reconcileBillingPeriod } from '../../lib/statementPeriod';
import { CHILD_TO_PARENT } from '../../lib/categoryGroups';
import { budgetForecasts, FORECAST_AFTER_DAYS } from '../../lib/forecast';
import { YearReviewLink } from './YearReview';
import type { BudgetGoal, FixedExpense, IncomeSource, TxnFocus } from '../../types';
import { buildStatementYearMap, monthAxisLabel, monthFullLabel, monthLabel, spendingMonth, spendingYear, transactionYear, type MonthBasis } from '../../lib/spendingMonth';
import { THEMES, categoryColor } from '../../lib/appearance';
import { useTheme } from '../../hooks/useTheme';
import { StatCard } from '../../components/ui/StatCard';
import type { Period, ViewData, ViewTxn } from './views/data';
import { daysBetween, todayIso } from '../../lib/cycle';
import { MONTHS, MONTHS_LONG } from './views/data';
import { fixedForMonth, incomeInMonth } from '../../lib/fixedExpenses';
import { GettingStarted } from './GettingStarted';
import { DemoLock, NeedsMore } from '../../components/ui/Locked';
import { Lock } from 'lucide-react';
import { TRENDS_NOTE } from './views/data';
import { useSlowLoading } from '../../hooks/useSlowLoading';
import { useClaudeAccess } from '../../lib/claudeAccess';
import { isPayment } from '../../lib/payments';
// The extra views load when first picked; Classic is built in
const TrendsView = lazyScreen(() => import('./views/TrendsView').then((m) => m.TrendsView));
const CashFlowView = lazyScreen(() => import('./views/CashFlowView').then((m) => m.CashFlowView));
const CalendarView = lazyScreen(() => import('./views/CalendarView').then((m) => m.CalendarView));

/* ── Build grouped category rows ── */
interface GroupedCategory {
  name: string;
  total: number;
  count: number;
  color: string;
  isParent: boolean;
  children?: CategoryStat[];
}

function buildGroupedCategories(byCategory: CategoryStat[], colorOf: (category: string) => string): GroupedCategory[] {
  const parentMap = new Map<string, { total: number; count: number; children: CategoryStat[] }>();
  const standalone: GroupedCategory[] = [];

  for (const cat of byCategory) {
    const parent = CHILD_TO_PARENT[cat.category];
    if (parent) {
      if (!parentMap.has(parent)) parentMap.set(parent, { total: 0, count: 0, children: [] });
      const g = parentMap.get(parent)!;
      g.total += cat.total;
      g.count += cat.count;
      g.children.push(cat);
    } else {
      standalone.push({
        name: cat.category,
        total: cat.total,
        count: cat.count,
        color: colorOf(cat.category),
        isParent: false,
      });
    }
  }

  // Always show a group under its group name, even when only one of its categories has spending,
  // so the same spending has the same name from one month to the next
  for (const [parent, data] of parentMap) {
    // A group named after its only category with spending (Groceries, say) is just that category
    if (data.children.length === 1 && data.children[0].category === parent) {
      standalone.push({ name: parent, total: data.total, count: data.count, color: colorOf(parent), isParent: false });
      continue;
    }
    data.children.sort((a, b) => b.total - a.total);
    standalone.push({
      name: parent,
      total: data.total,
      count: data.count,
      color: colorOf(parent),
      isParent: true,
      children: data.children,
    });
  }

  standalone.sort((a, b) => b.total - a.total);
  return standalone;
}

interface CategoryStat { category: string; total: number; count: number; }
interface PieSlice { id: string; label: string; value: number; color: string; reimbPct: number }
interface StatementInfo { id: string; statementDate: string; periodStart: string; periodEnd: string; totalBalance: number; filename: string; cardProfileId?: string; status?: string; }
interface TransactionDoc { statementId: string; transDate: string; amount: number; isCredit: boolean; cardholder: string; category: string; cardProfileId?: string; reimbursed?: boolean; partialPayAmount?: number; description?: string; confirmed?: boolean; cardEnding?: string; source?: string; }

interface CardProfileInfo { id: string; cardLabel: string; bankName: string; }

interface Props {
  /** Whether statements count in the month money was spent or the month the bill is paid */
  monthBasis: MonthBasis;
  onCategoryClick: (category: string) => void;
  onOpenTransactions: (focus: TxnFocus) => void;
  /** Go to Upload, to add a statement */
  onUploadStatement?: () => void;
  /** Open the one-at-a-time review for a statement; without it, Review opens Transactions filtered */
  onReview?: (statementId: string) => void;
  /** Open Settings › Income (from Cash flow’s income links) */
  onEditPlan?: () => void;
  /** Open Settings › Cards (from Get started, before there's a statement) */
  onSetUpCard?: () => void;
  /** Coming back from Transactions: scroll to where the dashboard was */
  restoreScroll?: number | null;
  onScrollRestored?: () => void;
  theme: 'dark' | 'light';
  householdId: string;
  selectedStatement: string;
  onStatementChange: (id: string) => void;
  /** '' = all years */
  selectedYear: string;
  /** Years with statements, newest first, for the year picker */
  availableYears: string[];
  onYearChange: (year: string) => void;
  closedYears: string[];
  cardholder: string;
  onCardholderChange: (cardholder: string) => void;
  selectedCard: string;
  onCardChange: (card: string) => void;
  stevieStatHighlight?: 'good' | 'bad' | null;
  excludeReimbursed?: boolean;
  /** Count reimbursed purchases again (turns off Exclude reimbursed) */
  onIncludeReimbursed?: () => void;
}

/** Whether each household had nothing yet when the dashboard last loaded (kept while the app is open) */
const knownEmpty = new Map<string, boolean>();

function fmtMoney(n: number): string {
  return n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });
}

/** Whole dollars, for guesses where cents would be false precision */
function fmtDollars(n: number): string {
  return n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });
}


/** The donut shows at most this many slices (style guide): with more groups, the largest
 *  PIE_MAX_SLICES - 1 get their own slice and the rest merge into one “smaller categories” wedge. */
const PIE_MAX_SLICES = 6;

export function Dashboard({
  onCategoryClick,
  onOpenTransactions,
  onUploadStatement,
  onReview,
  onEditPlan,
  onSetUpCard,
  restoreScroll,
  onScrollRestored,
  theme,
  householdId,
  selectedStatement,
  onStatementChange,
  selectedYear,
  availableYears,
  onYearChange,
  closedYears,
  cardholder,
  onCardholderChange,
  selectedCard,
  onCardChange,
  excludeReimbursed,
  onIncludeReimbursed,
  monthBasis,
}: Props) {
  const blurOn = useBlurAmounts();
  const { appearance, themeId, setThemeId } = useTheme();
  const colorOf = (category: string) => categoryColor(category);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [rawStatements, setStatements] = useState<StatementInfo[]>([]);
  const [fetchedTransactions, setAllTransactions] = useState<TransactionDoc[]>([]);
  // Purchases from bank alerts that no statement covers yet
  const [liveStatements, setLiveStatements] = useState<StatementInfo[]>([]);
  // Settings › Automatic purchases switched off: don't show them
  const [alertsOff, setAlertsOff] = useState(false);
  const [cardProfiles, setCardProfiles] = useState<CardProfileInfo[]>([]);
  const [fixedExpenses, setFixedExpenses] = useState<FixedExpense[]>([]);
  const [incomeSources, setIncomeSources] = useState<IncomeSource[]>([]);
  const [budgetGoals, setBudgetGoals] = useState<Map<string, number>>(new Map());
  const [loading, setLoading] = useState(true);
  const [trendHoverX, setTrendHoverX] = useState<number | null>(null);

  const [loadError, setLoadError] = useState(false);

  // Back from Transactions: once the charts are drawn, return to the same spot
  useEffect(() => {
    if (loading || restoreScroll == null) return;
    requestAnimationFrame(() => window.scrollTo({ top: restoreScroll }));
    onScrollRestored?.();
  }, [loading, restoreScroll, onScrollRestored]);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    const col = (name: string) => collection(db, 'households', householdId, name);
    const stmtQuery = query(col('statements'), orderBy('statementDate', 'desc'));

    // Everything the dashboard needs, fetched together. From the device's copy first (instant), then the server.
    const fetchAll = (fromCache: boolean) => {
      const get = fromCache ? getDocsFromCache : getDocs;
      const optional = (name: string) => get(col(name)).catch(() => null);
      return Promise.all([
        get(stmtQuery), get(col('transactions')), get(col('cardProfiles')),
        optional('fixedExpenses'), optional('incomeSources'), optional('budgetGoals'),
        (fromCache ? getDocFromCache : getDoc)(doc(db, 'households', householdId)).catch(() => null),
      ]);
    };

    // The device's copy shows first, then the server's. When the server's is the same, nothing is set
    // again, so the charts don't redraw for no change
    let shownSig = '';
    const signature = (snaps: Awaited<ReturnType<typeof fetchAll>>) => JSON.stringify(snaps.map((snap) =>
      !snap ? null : 'docs' in snap ? snap.docs.map((d) => [d.id, d.data()]) : snap.data() ?? null));
    const apply = (snaps: Awaited<ReturnType<typeof fetchAll>>) => {
      if (!alive) return;
      const sig = signature(snaps);
      if (sig === shownSig) { setLoading(false); return; }
      shownSig = sig;
      const [stmtSnap, txnSnap, cpSnap, feSnap, incSnap, bgSnap, houseSnap] = snaps;
      const stmts = stmtSnap.docs
        .map((d) => ({ id: d.id, ...d.data() } as StatementInfo))
        .filter((s) => s.periodStart && s.periodEnd);
      setStatements(stmts.filter((s) => s.status !== 'in-progress'));
      setLiveStatements(stmts.filter((s) => s.status === 'in-progress'));
      setAlertsOff(houseSnap?.get('alerts.off') === true);
      // Only purchases of a statement the dashboard can place in a month: one without dates, or left from a
      // deleted statement, would add to the totals with no month to show them in
      const placed = new Set(stmts.map((s) => s.id));
      setAllTransactions(txnSnap.docs.map((d) => d.data() as TransactionDoc).filter((t) => placed.has(t.statementId) && !isPayment(t)));
      setCardProfiles(cpSnap.docs.map((d) => ({ id: d.id, ...d.data() } as CardProfileInfo)));
      setFixedExpenses(feSnap ? feSnap.docs.map((d) => ({ id: d.id, ...d.data() } as FixedExpense)) : []);
      setIncomeSources(incSnap ? incSnap.docs.map((d) => ({ id: d.id, ...d.data() } as IncomeSource)) : []);
      const goals = new Map<string, number>();
      for (const d of bgSnap?.docs ?? []) {
        const data = d.data() as BudgetGoal;
        goals.set(data.category, data.monthlyAmount);
      }
      setBudgetGoals(goals);
      setLoading(false);
    };

    const load = async () => {
      setLoading(true);
      setLoadError(false);
      let shown = false;
      try {
        const cached = await fetchAll(true);
        // Only a full copy: statements saved on this device without their purchases would show Get started for a moment
        if (cached[0].size > 0 && cached[1].size > 0) { apply(cached); shown = true; }
      } catch { /* nothing on this device yet */ }
      try {
        apply(await withTimeout(fetchAll(false)));
      } catch (err) {
        console.error('Failed to load dashboard:', err);
        // Keep showing the device's copy if there is one; otherwise say so and offer a retry
        if (alive && !shown) { setLoading(false); setLoadError(true); }
      }
    };
    load();
    return () => { alive = false; };
  }, [householdId, loadAttempt]);

  // Charts only count statements; alert purchases are shown on their own until the statement arrives
  const liveIds = useMemo(() => new Set(liveStatements.map((s) => s.id)), [liveStatements]);
  const rawTransactions = useMemo(
    () => fetchedTransactions.filter((t) => !liveIds.has(t.statementId)),
    [fetchedTransactions, liveIds],
  );
  const soFar = useMemo(() => (alertsOff ? [] : liveStatements)
    .filter((s) => !selectedCard || s.cardProfileId === selectedCard)
    .map((s) => {
      const txns = fetchedTransactions
        .filter((t) => t.statementId === s.id && !t.isCredit && (!cardholder || t.cardholder === cardholder))
        .sort((a, b) => b.transDate.localeCompare(a.transDate));
      const total = txns.reduce((sum, t) => sum + (excludeReimbursed && t.reimbursed ? 0
        : excludeReimbursed && t.partialPayAmount != null && t.partialPayAmount > 0 ? t.partialPayAmount : t.amount), 0);
      return { statement: s, txns, total };
    })
    .filter((x) => x.txns.length > 0), [alertsOff, liveStatements, fetchedTransactions, selectedCard, cardholder, excludeReimbursed]);

  // Scope everything to the globally selected year (the year of each statement’s spending month)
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

  // Apply exclude-reimbursed filter: remove fully reimbursed, credits/refunds, adjust partial pays
  const effectiveTransactions = useMemo(() => excludeReimbursed
    ? allTransactions
        .filter((t) => !t.reimbursed && !(t.isCredit && t.category !== 'Payment'))
        .map((t) => t.partialPayAmount != null && t.partialPayAmount > 0 ? { ...t, amount: t.partialPayAmount } : t)
    : allTransactions,
  [allTransactions, excludeReimbursed]);

  // Compute stats from loaded data with filters applied
  const showCardFilter = cardProfiles.length > 1;

  const filteredCardTxns = useMemo(() => effectiveTransactions.filter((t) => {
    if (t.isCredit) return false;
    if (cardholder && t.cardholder !== cardholder) return false;
    if (selectedCard && t.cardProfileId !== selectedCard) return false;
    if (selectedStatement && t.statementId !== selectedStatement) return false;
    return true;
  }), [effectiveTransactions, cardholder, selectedCard, selectedStatement]);

  // Spending by category for the current filters (card charges only, no synthetic fixed expenses)
  const byCategory = useMemo<CategoryStat[]>(() => {
    const catMap = new Map<string, { total: number; count: number }>();
    for (const t of filteredCardTxns) {
      const existing = catMap.get(t.category) || { total: 0, count: 0 };
      existing.total += t.amount;
      existing.count++;
      catMap.set(t.category, existing);
    }
    return Array.from(catMap.entries())
      .map(([category, { total, count }]) => ({ category, total, count }))
      .sort((a, b) => b.total - a.total);
  }, [filteredCardTxns]);

  const totalSpending = byCategory.reduce((sum, c) => sum + c.total, 0);

  // Pie data — use parent-grouped totals; show top spenders as individual slices, merge the tail
  const groupedForPie = buildGroupedCategories(byCategory, colorOf);
  const sortedPieGroups = [...groupedForPie].sort((a, b) => b.total - a.total);

  // Compute per-category reimbursed amounts for pie (reimbursed + credits)
  const pieReimbByCategory = new Map<string, number>();
  for (const t of filteredCardTxns) {
    if (selectedStatement && t.statementId !== selectedStatement) continue;
    let reimbAmt = 0;
    if (t.reimbursed) reimbAmt = t.amount;
    else if (t.partialPayAmount != null && t.partialPayAmount > 0) reimbAmt = t.amount - t.partialPayAmount;
    if (reimbAmt > 0) {
      pieReimbByCategory.set(t.category, (pieReimbByCategory.get(t.category) || 0) + reimbAmt);
    }
  }
  for (const t of effectiveTransactions) {
    if (!t.isCredit || t.category === 'Payment') continue;
    if (cardholder && t.cardholder !== cardholder) continue;
    if (selectedCard && t.cardProfileId !== selectedCard) continue;
    if (selectedStatement && t.statementId !== selectedStatement) continue;
    pieReimbByCategory.set(t.category, (pieReimbByCategory.get(t.category) || 0) + t.amount);
  }

  const mainSlices: PieSlice[] = [];
  let otherTotal = 0;
  let otherCount = 0;
  let otherReimb = 0;
  const individualSlices = sortedPieGroups.length <= PIE_MAX_SLICES ? sortedPieGroups.length : PIE_MAX_SLICES - 1;
  for (let i = 0; i < sortedPieGroups.length; i++) {
    const g = sortedPieGroups[i];
    if (i < individualSlices) {
      let groupReimb = 0;
      if (g.isParent && g.children) {
        for (const child of g.children) groupReimb += pieReimbByCategory.get(child.category) || 0;
      } else {
        groupReimb = pieReimbByCategory.get(g.name) || 0;
      }
      mainSlices.push({
        id: g.name,
        label: g.name,
        value: Math.round(g.total * 100) / 100,
        color: g.color,
        reimbPct: g.total > 0 ? groupReimb / g.total : 0,
      });
    } else {
      otherTotal += g.total;
      otherCount++;
      if (g.isParent && g.children) {
        for (const child of g.children) otherReimb += pieReimbByCategory.get(child.category) || 0;
      } else {
        otherReimb += pieReimbByCategory.get(g.name) || 0;
      }
    }
  }
  if (otherTotal > 0) {
    const label = `${otherCount} smaller categor${otherCount === 1 ? 'y' : 'ies'}`;
    mainSlices.push({
      id: '__grouped__',
      label,
      value: Math.round(otherTotal * 100) / 100,
      color: colorOf('Other'),
      reimbPct: otherTotal > 0 ? otherReimb / otherTotal : 0,
    });
  }

  // Custom pie layer: draw hatched overlay on the reimbursed portion of each arc
  const ReimbursedOverlay = (props: PieCustomLayerProps<PieSlice>) => {
    const { dataWithArc, centerX, centerY } = props;
    if (!dataWithArc) return null;
    const patternId = 'pie-reimb-hatch';

    const makeArcPath = (sa: number, ea: number, ir: number, or2: number) => {
      // SVG arc from startAngle to endAngle (radians, 0 = top, clockwise)
      const sx = or2 * Math.sin(sa);
      const sy = -or2 * Math.cos(sa);
      const ex = or2 * Math.sin(ea);
      const ey = -or2 * Math.cos(ea);
      const ix = ir * Math.sin(ea);
      const iy = -ir * Math.cos(ea);
      const jx = ir * Math.sin(sa);
      const jy = -ir * Math.cos(sa);
      const la = ea - sa > Math.PI ? 1 : 0;
      return `M${sx},${sy} A${or2},${or2} 0 ${la} 1 ${ex},${ey} L${ix},${iy} A${ir},${ir} 0 ${la} 0 ${jx},${jy} Z`;
    };

    return (
      <g transform={`translate(${centerX},${centerY})`}>
        <defs>
          <pattern id={patternId} patternUnits="userSpaceOnUse" width="8" height="8" patternTransform="rotate(-45)">
            <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(255,255,255,0.5)" strokeWidth="4" />
          </pattern>
        </defs>
        {dataWithArc.map((datum) => {
          const slice = mainSlices.find((s) => s.id === datum.id);
          if (!slice || slice.reimbPct <= 0) return null;
          const a = datum.arc;
          const ir = typeof a.innerRadius === 'number' ? a.innerRadius : 0;
          const or2 = typeof a.outerRadius === 'number' ? a.outerRadius : 0;
          if (!or2) return null;
          const totalAngle = a.endAngle - a.startAngle;
          // Cap so hatching never covers more than 45% of the arc from the end,
          // keeping a clear padding around the centered percentage label
          const cappedPct = Math.min(slice.reimbPct, 0.35);
          const reimbAngle = totalAngle * cappedPct;
          // Hatch the end portion of the arc
          const reimbStart = a.endAngle - reimbAngle;
          return (
            <path
              key={String(datum.id)}
              d={makeArcPath(reimbStart, a.endAngle, ir, or2)}
              fill={`url(#${patternId})`}
              style={{ pointerEvents: 'none' }}
            />
          );
        })}
      </g>
    );
  };

  // Statement totals for line chart — only statements that belong to this card (or legacy stmts with
  // matching txns), so the trend / averages / day span don’t mix in other cards’ periods or $0 points.
  const sortedStmts = [...statements].sort((a, b) => a.statementDate.localeCompare(b.statementDate));
  const txnMatchesCardScope = (t: TransactionDoc) => {
    if (t.isCredit) return false;
    if (cardholder && t.cardholder !== cardholder) return false;
    if (selectedCard && t.cardProfileId !== selectedCard) return false;
    return true;
  };
  const chartStmts = selectedCard
    ? sortedStmts.filter((s) => {
        if (s.cardProfileId === selectedCard) return true;
        if (s.cardProfileId) return false;
        return effectiveTransactions.some((t) => t.statementId === s.id && txnMatchesCardScope(t));
      })
    : sortedStmts;

  const stmtTotals = chartStmts.map((s) => {
    const total = effectiveTransactions
      .filter((t) => t.statementId === s.id && txnMatchesCardScope(t))
      .reduce((sum, t) => sum + t.amount, 0);
    return {
      id: s.id,
      label: monthLabel(spendingMonth(s, monthBasis)),
      statementDate: s.statementDate,
      total: Math.round(total * 100) / 100,
    };
  });

  const trendChartTickDates =
    stmtTotals.length <= 7
      ? stmtTotals.map((s) => s.statementDate)
      : (() => {
          const n = stmtTotals.length;
          const maxTicks = 7;
          const step = Math.max(1, Math.ceil((n - 1) / (maxTicks - 1)));
          const idxs = new Set<number>([0, n - 1]);
          for (let i = step; i < n - 1; i += step) idxs.add(i);
          return [...idxs].sort((a, b) => a - b).map((i) => stmtTotals[i].statementDate);
        })();

  const avgSpending = stmtTotals.length > 0 ? stmtTotals.reduce((s, t) => s + t.total, 0) / stmtTotals.length : 0;
  // A usual month: every card's statements for a month added together, then averaged over the months.
  // (Averaging statements would mix a big card's month with a small card's.)
  const byMonth = new Map<string, number>();
  stmtTotals.forEach((t, i) => {
    const key = spendingMonth(chartStmts[i], monthBasis);
    byMonth.set(key, (byMonth.get(key) ?? 0) + t.total);
  });
  const monthlyAverage = byMonth.size > 0 ? [...byMonth.values()].reduce((a, b) => a + b, 0) / byMonth.size : 0;
  /** A usual statement on one card: its own statements only, since one card's month says nothing about another's */
  const usualFor = (cardProfileId?: string) => {
    const own = stmtTotals.filter((_, i) => chartStmts[i].cardProfileId === cardProfileId);
    return own.length ? own.reduce((s, t) => s + t.total, 0) / own.length : avgSpending;
  };

  const focusIdx = (() => {
    if (stmtTotals.length === 0) return -1;
    if (selectedStatement) {
      const i = stmtTotals.findIndex((s) => s.id === selectedStatement);
      return i >= 0 ? i : stmtTotals.length - 1;
    }
    return stmtTotals.length - 1;
  })();

  const focusTotal = focusIdx >= 0 ? stmtTotals[focusIdx].total : 0;
  const focusStmt = focusIdx >= 0 ? chartStmts[focusIdx] : null;
  const focusPeriodDays = focusStmt
    ? billingPeriodInclusiveDays(focusStmt.periodStart, focusStmt.periodEnd)
    : 1;

  // Compute refunds for the focused statement/view to show net spend
  const focusCredits = effectiveTransactions
    .filter((t) => {
      if (!t.isCredit || t.category === 'Payment') return false;
      if (cardholder && t.cardholder !== cardholder) return false;
      if (selectedCard && t.cardProfileId !== selectedCard) return false;
      if (selectedStatement && t.statementId !== selectedStatement) return false;
      return true;
    })
    .reduce((sum, t) => sum + t.amount, 0);
  const focusReimbursed = filteredCardTxns
    .filter((t) => {
      if (selectedStatement && t.statementId !== selectedStatement) return false;
      return t.reimbursed || (t.partialPayAmount != null && t.partialPayAmount > 0);
    })
    .reduce((sum, t) => {
      if (t.reimbursed) return sum + t.amount;
      return sum + (t.amount - t.partialPayAmount!);
    }, 0);
  const focusTotalRefunds = focusCredits + focusReimbursed;
  const focusNetSpend = (selectedStatement ? focusTotal : totalSpending) - focusTotalRefunds;

  const stmtsWithPeriod = chartStmts.filter((s) => s.periodStart && s.periodEnd);
  const allStatementsSpanDays =
    stmtsWithPeriod.length === 0
      ? 1
      : (() => {
          const reconciled = stmtsWithPeriod.map((s) => reconcileBillingPeriod(s.periodStart, s.periodEnd));
          const minStart = reconciled.reduce((min, r) => (r.periodStart < min ? r.periodStart : min), reconciled[0].periodStart);
          const maxEnd = reconciled.reduce((max, r) => (r.periodEnd > max ? r.periodEnd : max), reconciled[0].periodEnd);
          return billingPeriodInclusiveDays(minStart, maxEnd);
        })();

  const dailyAverageInPeriod = selectedStatement
    ? focusIdx >= 0
      ? focusTotal / focusPeriodDays
      : 0
    : chartStmts.length > 0
      ? totalSpending / allStatementsSpanDays
      : 0;

  const dailySpending = selectedStatement
    ? Object.values(
        filteredCardTxns
          .filter((t) => t.statementId === selectedStatement)
          .reduce<Record<string, { transDate: string; total: number; count: number }>>((acc, t) => {
            if (!acc[t.transDate]) acc[t.transDate] = { transDate: t.transDate, total: 0, count: 0 };
            acc[t.transDate].total += t.amount;
            acc[t.transDate].count++;
            return acc;
          }, {})
      ).sort((a, b) => a.transDate.localeCompare(b.transDate))
    : [];

  const isDark = theme === 'dark';
  /** The palette's chart color: the one accent in every single-series chart. */
  const chartAccent = appearance.chart[theme];

  /** The overview charts wear the scheme's own surfaces and text, like the rest of the page */
  const tk = appearance.scheme[theme];
  const nivoTheme = {
    text: { fill: tk.text },
    tooltip: {
      container: {
        background: tk.tip,
        border: `1px solid ${tk.border}`,
        borderRadius: '8px',
        color: tk.text,
        fontSize: '13px',
        fontFamily: 'var(--font-ui)',
        boxShadow: isDark ? '0 4px 12px rgba(0,0,0,0.4)' : '0 4px 12px rgba(0,0,0,0.08)',
      },
    },
    grid: { line: { stroke: tk.grid } },
    axis: {
      ticks: { text: { fill: tk.axis, fontSize: 11, fontFamily: 'var(--font-figures)' } },
      legend: { text: { fill: tk.axis, fontSize: 11, fontFamily: 'var(--font-ui)' } },
    },
    labels: { text: { fill: '#ffffff', fontSize: 11, fontWeight: 600, fontFamily: 'var(--font-ui)' } },
    crosshair: {
      line: {
        stroke: 'transparent',
        strokeWidth: 0,
      },
    },
  };

  // For bar chart x-axis: show every Nth label if there are too many.
  const isMobile = typeof window !== 'undefined' && window.innerWidth <= 640;
  const barTickValues: string[] = (() => {
    if (dailySpending.length === 0) return [];
    const allLabels = dailySpending.map((d) => d.transDate.slice(5));
    if (isMobile) {
      // Mobile: show only first, middle, and last dates
      if (allLabels.length <= 3) return allLabels;
      return [allLabels[0], allLabels[Math.floor(allLabels.length / 2)], allLabels[allLabels.length - 1]];
    }
    // Desktop: show every label, or every 2nd/3rd if crowded
    const interval = allLabels.length > 20 ? 3 : allLabels.length > 10 ? 2 : 1;
    return allLabels.filter((_, i) => i % interval === 0);
  })();

  /* ── Data for the theme dashboards (Trends, Cash flow, Calendar): statements grouped by month ── */
  // Card charges, plus each refund or reimbursement as a negative amount in the same category,
  // so totals are net (what was really spent) while purchases stay countable on their own
  const viewTxns: ViewTxn[] = [];
  for (const t of effectiveTransactions) {
    if (cardholder && t.cardholder !== cardholder) continue;
    if (selectedCard && t.cardProfileId !== selectedCard) continue;
    const base = { statementId: t.statementId, transDate: t.transDate, category: t.category, cardholder: t.cardholder, description: t.description };
    if (t.isCredit) {
      if (t.category !== 'Payment') viewTxns.push({ ...base, amount: -Math.abs(t.amount), refund: true });
      continue;
    }
    if (t.category === 'Payment') continue;
    viewTxns.push({ ...base, amount: t.amount });
    const back = t.reimbursed ? t.amount : t.partialPayAmount != null && t.partialPayAmount > 0 ? t.amount - t.partialPayAmount : 0;
    if (back > 0) viewTxns.push({ ...base, amount: -back, refund: true });
  }
  const netByStatement = new Map<string, { net: number; refunds: number }>();
  for (const t of viewTxns) {
    const e = netByStatement.get(t.statementId) ?? { net: 0, refunds: 0 };
    e.net += t.amount;
    if (t.refund) e.refunds -= t.amount;
    netByStatement.set(t.statementId, e);
  }
  const periods: Period[] = (() => {
    const byKey = new Map<string, Period>();
    for (const s of chartStmts) {
      const key = spendingMonth(s, monthBasis);
      if (!key) continue;
      const d = new Date(+key.slice(0, 4), +key.slice(5, 7) - 1, 1);
      const r = reconcileBillingPeriod(s.periodStart, s.periodEnd);
      const total = netByStatement.get(s.id)?.net ?? 0;
      const refunds = netByStatement.get(s.id)?.refunds ?? 0;
      const p = byKey.get(key);
      if (p) {
        p.statementIds.push(s.id);
        p.cycles = { ...p.cycles, [s.id]: { start: r.periodStart, end: r.periodEnd } };
        p.start = r.periodStart < p.start ? r.periodStart : p.start;
        p.end = r.periodEnd > p.end ? r.periodEnd : p.end;
        p.total += total;
        p.refunds += refunds;
      } else {
        byKey.set(key, {
          key,
          label: `${MONTHS[d.getMonth()]} '${String(d.getFullYear()).slice(-2)}`,
          longLabel: `${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`,
          statementIds: [s.id],
          cycles: { [s.id]: { start: r.periodStart, end: r.periodEnd } },
          start: r.periodStart,
          end: r.periodEnd,
          total,
          refunds,
        });
      }
    }
    return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
  })();
  const selectedPeriodIdx = selectedStatement ? periods.findIndex((p) => p.statementIds.includes(selectedStatement)) : -1;
  const viewData: ViewData = {
    txns: viewTxns,
    periods,
    selectedStatement,
    focusIndex: selectedPeriodIdx >= 0 ? selectedPeriodIdx : periods.length - 1,
    fixedExpenses,
    incomeSources,
    budgetGoals,
    mode: theme,
    fmt: fmtMoney,
    onCategoryClick,
    onOpen: onOpenTransactions,
    yearLabel: selectedYear || (periods.length ? `${periods[0].label} to ${periods[periods.length - 1].label}` : ''),
    // Picking a month in a chart moves the statement filter too, so the two always agree
    onPick: (i) => onStatementChange(i === null ? '' : periods[i]?.statementIds[0] ?? ''),
    onEditPlan,
  };
  const themeView = themeId === 'classic' || periods.length === 0 ? null : themeId;
  // Trends compares months, so with one month there's nothing to compare yet
  const trendsLocked = periods.length === 1;

  // The open statement is this month, not history: Overview shows it first, above the totals
  const showSoFar = !loading && !loadError && !selectedStatement && !themeView && soFar.length > 0;
  // Year, month, card and person, beside the view tabs
  const scopeBar = (
    <ScopeBar
      excludeReimbursed={excludeReimbursed}
      onIncludeReimbursed={onIncludeReimbursed}
      years={availableYears}
      year={selectedYear}
      onYear={onYearChange}
      closedYears={closedYears}
      statements={statementOptions(
        statements.filter((s) => !selectedCard || s.cardProfileId === selectedCard),
        monthBasis,
        showCardFilter && !selectedCard ? (id) => cardProfiles.find((p) => p.id === id)?.cardLabel : undefined,
      )}
      statement={selectedStatement}
      onStatement={onStatementChange}
      cards={cardProfiles.map((p) => ({ value: p.id, label: p.cardLabel }))}
      card={selectedCard}
      onCard={(value) => {
        onCardChange(value);
        if (value && selectedStatement) {
          const stmt = statements.find((s) => s.id === selectedStatement);
          if (stmt && stmt.cardProfileId !== value) onStatementChange('');
        }
      }}
      people={peopleOptions(effectiveTransactions.map((t) => t.cardholder))}
      person={cardholder}
      onPerson={onCardholderChange}
    />
  );

  // Nothing yet: no statement and no cycle open. Views and filters would have nothing to switch between
  const claude = useClaudeAccess(householdId);
  // While loading, go by what the last visit found, so the views and filters don't flash in and out
  const nothingYet = loading
    ? knownEmpty.get(householdId) === true
    : !loadError && rawStatements.length === 0 && liveStatements.length === 0;
  if (!loading && !loadError) knownEmpty.set(householdId, nothingYet);
  const slowLoading = useSlowLoading(loading);

  return (
    <div className="dashboard">
      {!nothingYet && <div className="dashboard-top-bar dashboard-top-bar--views">
        <div className="theme-seg view-switch" role="radiogroup" aria-label="Dashboard view">
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={themeId === t.id}
              className={themeId === t.id ? 'is-on' : undefined}
              title={t.id === 'trends' && trendsLocked ? TRENDS_NOTE : t.question}
              onClick={() => setThemeId(t.id)}
            >
              {t.id === 'trends' && trendsLocked && <Lock size={12} strokeWidth={2.25} className="view-lock" aria-label="Locked:" />}
              {t.name}
            </button>
          ))}
        </div>
        {scopeBar}
      </div>}

      {showSoFar && <div className="so-far-stack">{soFar.map(({ statement: s, txns, total }) => (
        <SoFarCard
          key={s.id}
          total={total}
          typical={usualFor(s.cardProfileId)}
          txns={txns}
          budgets={budgetGoals}
          periodStart={s.periodStart}
          periodEnd={s.periodEnd}
          cardLabel={cardProfiles.find((p) => p.id === s.cardProfileId)?.cardLabel}
          onOpen={() => onOpenTransactions({ statement: s.id })}
          onReview={() => (onReview ? onReview(s.id) : onOpenTransactions({ statement: s.id, unconfirmed: true }))}
          onUpload={onUploadStatement}
          onClose={async () => {
            // Every purchase confirmed and the cycle over: the month joins the dashboard as it is.
            // Uploading its statement later checks it and replaces it (see Upload).
            await updateDoc(doc(db, 'households', householdId, 'statements', s.id), {
              status: 'finalized',
              closedWithoutStatement: true,
              uploadedAt: Timestamp.now(),
            });
            setLoadAttempt((n) => n + 1);
          }}
        />
      ))}</div>}

      {loadError ? (
        <div className="load-error" role="alert">
          <p>Couldn't load your data. Check your connection and try again.</p>
          <button type="button" className="btn btn-save" onClick={() => setLoadAttempt((n) => n + 1)}>Try again</button>
        </div>
      ) : loading ? (
        slowLoading && <div className="dashboard-skeleton">
          <div className="stats-summary">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="spark-card skeleton-card">
                <div className="skeleton-line skeleton-label" />
                <div className="skeleton-line skeleton-value" />
                <div className="skeleton-line skeleton-sub" />
              </div>
            ))}
          </div>
          <div className="charts-grid">
            <div className="chart-card skeleton-card">
              <div className="skeleton-line skeleton-label" />
              <div className="skeleton-chart skeleton-chart--stevie"><StevieLoader size="sm" /></div>
            </div>
            <div className="chart-card skeleton-card">
              <div className="skeleton-line skeleton-label" />
              <div className="skeleton-chart" />
            </div>
          </div>
          <div className="category-breakdown skeleton-card">
            <div className="skeleton-line skeleton-label" />
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="skeleton-line skeleton-row" />
            ))}
          </div>
        </div>
      ) : byCategory.length === 0 ? (
        <GettingStarted
          hasCard={cardProfiles.length > 0}
          hasPay={incomeSources.length > 0}
          claude={claude}
          onSetUpCard={onSetUpCard}
          onUpload={onUploadStatement}
          onAddPay={onEditPlan}
        />
      ) : themeView ? (
        <div key={`${themeView}-${selectedStatement}`}>
          <Suspense fallback={<div className="auth-loading"><StevieLoader /></div>}>
            {themeView === 'trends' && (trendsLocked
              ? <NeedsMore whole note={TRENDS_NOTE}><TrendsView data={viewData} /></NeedsMore>
              : <TrendsView data={viewData} />)}
            {themeView === 'cashflow' && <CashFlowView data={viewData} />}
            {themeView === 'calendar' && <CalendarView data={viewData} />}
          </Suspense>
        </div>
      ) : (
        <>
          {(() => {
            // Compute top category by net amount (gross minus reimbursements/refunds)
            const getGroupReimb = (g: GroupedCategory) =>
              g.isParent && g.children
                ? g.children.reduce((sum, c) => sum + (pieReimbByCategory.get(c.category) || 0), 0)
                : pieReimbByCategory.get(g.name) || 0;
            const netSortedGroups = [...groupedForPie].sort((a, b) => (b.total - getGroupReimb(b)) - (a.total - getGroupReimb(a)));
            const topGroup = netSortedGroups.length > 0 ? netSortedGroups[0] : null;
            const topGroupNet = topGroup ? topGroup.total - getGroupReimb(topGroup) : 0;

            const statsCells: { label: string; value: string; detail?: string; detailHighlight?: string; detailHighlightColor?: string; valueColor?: string }[] = [
              {
                label: selectedStatement ? 'Statement period' : selectedYear ? `${selectedYear} spending` : 'Total spending',
                value: selectedStatement
                  ? focusIdx >= 0 ? fmtMoney(focusTotal) : '$0.00'
                  : fmtMoney(totalSpending),
                detail: focusTotalRefunds > 0 ? 'Net spend: ' : undefined,
                detailHighlight: focusTotalRefunds > 0 ? fmtMoney(focusNetSpend) : undefined,
                detailHighlightColor: focusTotalRefunds > 0 && focusNetSpend !== focusTotal ? 'var(--green)' : undefined,
              },
              {
                label: 'Monthly average',
                value: fmtMoney(monthlyAverage),
                detail: `Across ${byMonth.size} month${byMonth.size !== 1 ? 's' : ''}`,
              },
              {
                label: 'Daily average',
                value: chartStmts.length > 0
                  ? fmtMoney(Math.round(dailyAverageInPeriod * 100) / 100)
                  : '$0.00',
                detail: selectedStatement && focusStmt
                  ? `${focusPeriodDays} day${focusPeriodDays !== 1 ? 's' : ''} in period`
                  : chartStmts.length > 0
                    ? `${allStatementsSpanDays} day${allStatementsSpanDays !== 1 ? 's' : ''} across all statements`
                    : undefined,
              },
              {
                label: 'Top category',
                value: topGroup ? topGroup.name : '--',
                detailHighlight: topGroup ? fmtMoney(topGroupNet) : undefined,
              },
            ];

            // Build monthly rows if applicable
            let monthlyRows: { label: string; value: string; valueColor?: string; detail?: string; detailHighlight?: string; detailHighlightColor?: string }[] | null = null;
            if (selectedStatement && fixedExpenses.length > 0) {
              // The month this statement counts as, so income and fixed bills are the ones that applied then
              const monthKey = periods.find((p) => p.statementIds.includes(selectedStatement))?.key ?? new Date().toISOString().slice(0, 7);
              const fixedMonthly = fixedForMonth(fixedExpenses, monthKey).reduce((sum, e) => sum + e.amount, 0);
              const selectedStmtInfo = focusStmt;
              const selectedMonth = selectedStmtInfo ? spendingMonth(selectedStmtInfo, monthBasis) : '';
              const sameMonthStmtIds = new Set(
                statements
                  .filter((s) => spendingMonth(s, monthBasis) === selectedMonth)
                  .map((s) => s.id)
              );
              const allCardsMonthlySpending = effectiveTransactions
                .filter((t) => !t.isCredit && sameMonthStmtIds.has(t.statementId))
                .reduce((sum, t) => sum + t.amount, 0);
              const cardPortion = selectedMonth ? allCardsMonthlySpending : (focusIdx >= 0 ? focusTotal : 0);
              const totalMonthly = cardPortion + fixedMonthly;
              // Everyone's pay in that month, including earlier amounts from before a raise
              const totalIncome = incomeSources.reduce((sum, s) => sum + incomeInMonth(s, monthKey), 0);
              const reimbursedAmount = effectiveTransactions
                .filter((t) => !t.isCredit && sameMonthStmtIds.has(t.statementId) && (t.reimbursed || (t.partialPayAmount != null && t.partialPayAmount > 0)))
                .reduce((sum, t) => {
                  if (t.reimbursed) return sum + t.amount;
                  return sum + (t.amount - t.partialPayAmount!);
                }, 0);
              const creditAmount = effectiveTransactions
                .filter((t) => t.isCredit && t.category !== 'Payment' && sameMonthStmtIds.has(t.statementId))
                .reduce((sum, t) => sum + t.amount, 0);
              const totalRefunds = creditAmount + reimbursedAmount;
              const surplus = totalIncome - totalMonthly + totalRefunds;

              monthlyRows = [];
              if (incomeSources.length > 0) {
                monthlyRows.push({ label: 'Monthly income', value: fmtMoney(totalIncome), detail: 'Surplus: ', detailHighlight: `${surplus < 0 ? '-' : ''}${fmtMoney(Math.abs(surplus))}`, detailHighlightColor: surplus >= 0 ? 'var(--green)' : 'var(--red)', valueColor: undefined });
              }
              monthlyRows.push({
                label: 'Total spending',
                value: fmtMoney(totalMonthly),
                detail: 'Fixed: ',
                detailHighlight: fmtMoney(fixedMonthly),
              });
              monthlyRows.push({
                label: 'Refunds',
                value: totalRefunds > 0 ? `-${fmtMoney(totalRefunds)}` : '$0.00',
                valueColor: totalRefunds > 0 ? 'var(--green)' : undefined,
                detail: excludeReimbursed ? 'Excluded by setting' : 'Includes cashback & reimbursements',
              });
            }

            // When monthly rows exist, keep only statement period total and replace the rest with monthly stats
            const displayCells = monthlyRows
              ? [statsCells[0], ...monthlyRows]
              : statsCells;

            return (
              <div className="monthly-summary-compact">
                <div className="monthly-summary-grid monthly-summary-grid--4">
                  {displayCells.map((c, i) => (
                    <StatCard
                      key={c.label}
                      label={c.label}
                      value={c.value}
                      valueColor={c.valueColor}
                      detail={(c.detail || c.detailHighlight) && <>{c.detail}{c.detailHighlight && <span className="money" style={c.detailHighlightColor ? { color: c.detailHighlightColor } : undefined}>{c.detailHighlight}</span>}</>}
                    >
                      {i === 0 && !selectedStatement && (
                        <YearReviewLink
                          year={selectedYear}
                          today={todayIso()}
                          statements={rawStatements}
                          txns={fetchedTransactions}
                          incomeSources={incomeSources}
                          fixedExpenses={fixedExpenses}
                          monthBasis={monthBasis}
                        />
                      )}
                    </StatCard>
                  ))}
                </div>
              </div>
            );
          })()}

          <div className="charts-grid">
            {!selectedStatement && showCardFilter && !selectedCard && (() => {
              const cardSpending = cardProfiles.map((p) => {
                const total = filteredCardTxns
                  .filter((t) => t.cardProfileId === p.id)
                  .reduce((sum, t) => sum + t.amount, 0);
                return { card: p.cardLabel, amount: Math.round(total * 100) / 100 };
              }).filter((d) => d.amount > 0);

              if (cardSpending.length === 0) return (
                <div className="chart-card">
                  <h3>Spending by card</h3>
                  <div className="chart-placeholder">
                    <p>No spending data yet.</p>
                  </div>
                </div>
              );

              return (
                <div className="chart-card">
                  <h3>Spending by card</h3>
                  <div style={{ height: 340 }}>
                    <ResponsiveBar
                      data={cardSpending}
                      keys={['amount']}
                      indexBy="card"
                      margin={{ top: 10, right: 10, bottom: 55, left: 65 }}
                      padding={0.4}
                      colors={[chartAccent]}
                      theme={nivoTheme}
                      axisLeft={{ format: (v) => `$${Number(v).toLocaleString()}`, tickSize: 0, tickPadding: 8, tickValues: 5 }}
                      axisBottom={{ tickSize: 0, tickPadding: 12 }}
                      enableGridX={false}
                      gridYValues={5}
                      enableLabel={false}
                      borderRadius={4}
                      tooltip={({ indexValue, value }) => (
                        <div className="nivo-tip">
                          {indexValue}: <strong>{fmtMoney(value as number)}</strong>
                        </div>
                      )}
                    />
                  </div>
                </div>
              );
            })()}

            {!selectedStatement && (!showCardFilter || selectedCard) && stmtTotals.length < 2 && (
              <div className="chart-card">
                <h3>Spending trend</h3>
                <NeedsMore note={TRENDS_NOTE}><div className="chart-placeholder chart-placeholder--locked" /></NeedsMore>
              </div>
            )}

            {!selectedStatement && (!showCardFilter || selectedCard) && stmtTotals.length >= 2 && (
              <div className="chart-card chart-card--overflow-visible">
                <h3>Spending trend</h3>
                <div
                  className="trend-chart-wrap"
                  style={{ height: 340 }}
                  onMouseMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setTrendHoverX(e.clientX - rect.left);
                  }}
                  onMouseLeave={() => setTrendHoverX(null)}
                >
                  <ResponsiveLine
                    data={[{
                      id: 'Spending',
                      data: stmtTotals.map((s) => ({ x: s.statementDate, y: s.total })),
                    }]}
                    margin={{ top: 10, right: 28, bottom: 72, left: 58 }}
                    xScale={{ type: 'point' }}
                    yScale={{ type: 'linear', min: 0, max: 'auto' }}
                    curve="monotoneX"
                    colors={[chartAccent]}
                    lineWidth={2.5}
                    theme={nivoTheme}
                    axisLeft={{
                      format: (v) => `$${Number(v).toLocaleString()}`,
                      tickSize: 0,
                      tickPadding: 8,
                      tickValues: 5,
                    }}
                    axisBottom={{
                      tickSize: 0,
                      tickPadding: 14,
                      tickRotation: -32,
                      tickValues: trendChartTickDates,
                      format: (v) => monthAxisLabel(spendingMonth(chartStmts.find((s) => s.statementDate === String(v)) ?? { statementDate: String(v) }, monthBasis)),
                    }}
                    gridYValues={5}
                    enableGridX={false}
                    enablePoints={false}
                    enableSlices="x"
                    enableCrosshair={false}
                    enableArea={true}
                    areaBaselineValue={0}
                    areaOpacity={1}
                    defs={[{
                      id: 'areaGradient',
                      type: 'linearGradient',
                      colors: [
                        { offset: 0, color: chartAccent, opacity: 0.16 },
                        { offset: 100, color: chartAccent, opacity: 0 },
                      ],
                    }]}
                    fill={[{ match: '*', id: 'areaGradient' }]}
                    useMesh={true}
                    sliceTooltip={({ slice }) => {
                      const xRaw = slice.points[0].data.x;
                      const iso = typeof xRaw === 'string' ? xRaw : String(xRaw);
                      return (
                        <div className="nivo-tip">
                          {monthFullLabel(spendingMonth(chartStmts.find((s) => s.statementDate === iso) ?? { statementDate: iso }, monthBasis))}: <strong>{fmtMoney(Number(slice.points[0].data.y))}</strong>
                        </div>
                      );
                    }}
                  />
                  {trendHoverX !== null && (
                    <div className="trend-hover-line" style={{ left: `${trendHoverX}px` }} />
                  )}
                </div>
              </div>
            )}

            {selectedStatement && dailySpending.length > 0 && (
              <div className="chart-card">
                <h3>Daily spending</h3>
                <div style={{ height: 340 }}>
                  <ResponsiveBar
                    data={dailySpending.map((d) => ({
                      day: d.transDate.slice(5),
                      amount: Math.round(d.total * 100) / 100,
                    }))}
                    keys={['amount']}
                    indexBy="day"
                    margin={{ top: 10, right: 10, bottom: isMobile ? 48 : 40, left: isMobile ? 48 : 55 }}
                    padding={0.35}
                    colors={[chartAccent]}
                    theme={nivoTheme}
                    axisLeft={{ format: (v) => `$${Number(v).toLocaleString()}`, tickSize: 0, tickPadding: 6, tickValues: 5 }}
                    axisBottom={{
                      tickSize: 0,
                      tickPadding: 6,
                      tickRotation: isMobile ? -35 : 0,
                      tickValues: barTickValues,
                    }}
                    enableGridX={false}
                    gridYValues={5}
                    enableLabel={false}
                    borderRadius={3}
                    tooltip={({ indexValue, value }) => (
                      <div className="nivo-tip">
                        {indexValue}: <strong>{fmtMoney(value as number)}</strong>
                      </div>
                    )}
                  />
                </div>
              </div>
            )}

            <div className="chart-card">
              <h3>{selectedStatement ? 'Category split' : 'Spending by category'}</h3>
              <div className="pie-chart-wrap">
                <ResponsivePie
                  data={mainSlices}
                  margin={{ top: 15, right: 15, bottom: 15, left: 15 }}
                  innerRadius={0.5}
                  padAngle={0.8}
                  cornerRadius={3}
                  colors={(d) => d.data.color}
                  borderWidth={0}
                  theme={nivoTheme}
                  layers={['arcs', ReimbursedOverlay, 'arcLabels', 'legends']}
                  enableArcLinkLabels={false}
                  arcLabelsSkipAngle={18}
                  arcLabelsTextColor="#ffffff"
                  arcLabel={(d) => `${((d.arc.endAngle - d.arc.startAngle) / (2 * Math.PI) * 100).toFixed(0)}%`}
                  tooltip={({ datum }) => (
                    <div className="nivo-tip">
                      <span className="nivo-tip-dot" style={{ background: datum.color }} />
                      {datum.label}: <strong>{fmtMoney(datum.value)}</strong>
                      <span className="nivo-tip-pct">
                        ({((datum.value / totalSpending) * 100).toFixed(1)}%)
                      </span>
                    </div>
                  )}
                  onClick={(d) => {
                    const id = d.id as string;
                    if (!id.startsWith('Other') && id !== '__grouped__') onCategoryClick(id);
                  }}
                />
              </div>
              <div className="pie-legend">
                {mainSlices.map((s) => (
                  <div
                    key={s.id}
                    className="pie-legend-item"
                    onClick={() => { if (!s.id.startsWith('Other') && s.id !== '__grouped__') onCategoryClick(s.id); }}
                  >
                    <span className="pie-legend-dot" style={{ background: s.color }} />
                    <span>{s.label}</span>
                    <span className="pie-legend-pct">{((s.value / totalSpending) * 100).toFixed(1)}%</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="category-breakdown">
            <h3>Category breakdown</h3>
            <div className="category-bars">
              {(() => {
                const grouped = buildGroupedCategories(byCategory, colorOf);
                // Compute per-category reimbursed amounts (fully reimbursed + partial pay difference + credits)
                const reimbursedByCategory = new Map<string, number>();
                for (const t of filteredCardTxns) {
                  if (selectedStatement && t.statementId !== selectedStatement) continue;
                  let reimbAmt = 0;
                  if (t.reimbursed) reimbAmt = t.amount;
                  else if (t.partialPayAmount != null && t.partialPayAmount > 0) reimbAmt = t.amount - t.partialPayAmount;
                  if (reimbAmt > 0) {
                    reimbursedByCategory.set(t.category, (reimbursedByCategory.get(t.category) || 0) + reimbAmt);
                  }
                }
                // Also include credit transactions (refunds) in the hatched portion
                for (const t of effectiveTransactions) {
                  if (!t.isCredit || t.category === 'Payment') continue;
                  if (cardholder && t.cardholder !== cardholder) continue;
                  if (selectedCard && t.cardProfileId !== selectedCard) continue;
                  if (selectedStatement && t.statementId !== selectedStatement) continue;
                  reimbursedByCategory.set(t.category, (reimbursedByCategory.get(t.category) || 0) + t.amount);
                }
                // Sort by net amount (total minus reimbursements/refunds)
                const getGroupReimb = (g: GroupedCategory) =>
                  g.isParent && g.children
                    ? g.children.reduce((sum, c) => sum + (reimbursedByCategory.get(c.category) || 0), 0)
                    : reimbursedByCategory.get(g.name) || 0;
                grouped.sort((a, b) => (b.total - getGroupReimb(b)) - (a.total - getGroupReimb(a)));
                // Also sort children within parent groups by net amount
                for (const g of grouped) {
                  if (g.isParent && g.children) {
                    g.children.sort((a, b) =>
                      (b.total - (reimbursedByCategory.get(b.category) || 0)) -
                      (a.total - (reimbursedByCategory.get(a.category) || 0))
                    );
                  }
                }
                const maxTotal = grouped.length > 0 ? grouped[0].total : 1;
                return grouped.map((group) => {
                  const pct = (group.total / totalSpending) * 100;
                  const isExpanded = expandedGroups.has(group.name);

                  if (!group.isParent) {
                    const reimb = reimbursedByCategory.get(group.name) || 0;
                    const reimbPct = group.total > 0 ? (reimb / group.total) * 100 : 0;
                    const budgetLimit = selectedStatement ? budgetGoals.get(group.name) : undefined;
                    return (
                      <div key={group.name} className="category-bar-row clickable" onClick={() => onCategoryClick(group.name)}>
                        <div className="category-bar-label">
                          <span className="cat-dot" style={{ background: group.color }} />
                          {group.name}
                        </div>
                        <div className="category-bar-track">
                          <div className="category-bar-fill" style={{ width: `${(group.total / maxTotal) * 100}%`, background: group.color }}>
                            {reimbPct > 0 && (
                              <div className="category-bar-reimb" style={{ width: `${reimbPct}%` }} title={blurOn ? undefined : `${fmtMoney(reimb)} refunded/reimbursed`} />
                            )}
                          </div>
                          {budgetLimit !== undefined && (
                            <div
                              className={`budget-marker ${group.total > budgetLimit ? 'budget-marker--over' : ''}`}
                              style={{ left: `${Math.min((budgetLimit / maxTotal) * 100, 100)}%` }}
                              title={blurOn ? undefined : `Budget: ${fmtMoney(budgetLimit)}`}
                            />
                          )}
                        </div>
                        <div className="category-bar-amount">
                          {reimb > 0 ? (
                            <span className="category-bar-amount-reimb">
                              <span className="category-bar-amount-original">{fmtMoney(group.total)}</span>
                              <span className="category-bar-amount-net">{fmtMoney(group.total - reimb)}</span>
                            </span>
                          ) : fmtMoney(group.total)}
                        </div>
                        <div className="category-bar-pct">{pct.toFixed(1)}%</div>
                        <div className="category-bar-count">{group.count} txn{group.count !== 1 ? 's' : ''}</div>
                      </div>
                    );
                  }

                  const groupReimb = group.children
                    ? group.children.reduce((sum, c) => sum + (reimbursedByCategory.get(c.category) || 0), 0)
                    : 0;
                  const groupReimbPct = group.total > 0 ? (groupReimb / group.total) * 100 : 0;
                  // The group's budget: its own, else the sum of its categories' budgets
                  const childBudgets = (group.children ?? []).map((c) => budgetGoals.get(c.category)).filter((b): b is number => b !== undefined);
                  const groupBudget = !selectedStatement
                    ? undefined
                    : budgetGoals.get(group.name) ?? (childBudgets.length > 0 ? childBudgets.reduce((a, b) => a + b, 0) : undefined);

                  return (
                    <div key={group.name} className="category-group">
                      <div
                        className="category-bar-row clickable category-parent-row"
                        onClick={() => {
                          setExpandedGroups((prev) => {
                            const next = new Set(prev);
                            if (next.has(group.name)) next.delete(group.name);
                            else next.add(group.name);
                            return next;
                          });
                        }}
                      >
                        <div className="category-bar-label">
                          <span className="cat-dot" style={{ background: group.color }} />
                          {group.name}
                          <span className="cat-sub-count">({group.children!.length})</span>
                        </div>
                        <div className="category-bar-track">
                          <div className="category-bar-fill" style={{ width: `${(group.total / maxTotal) * 100}%`, background: group.color }}>
                            {groupReimbPct > 0 && (
                              <div className="category-bar-reimb" style={{ width: `${groupReimbPct}%` }} title={blurOn ? undefined : `${fmtMoney(groupReimb)} reimbursed`} />
                            )}
                          </div>
                          {groupBudget !== undefined && (
                            <div
                              className={`budget-marker ${group.total > groupBudget ? 'budget-marker--over' : ''}`}
                              style={{ left: `${Math.min((groupBudget / maxTotal) * 100, 100)}%` }}
                              title={blurOn ? undefined : `Budget: ${fmtMoney(groupBudget)}`}
                            />
                          )}
                        </div>
                        <div className="category-bar-amount">
                          {groupReimb > 0 ? (
                            <span className="category-bar-amount-reimb">
                              <span className="category-bar-amount-original">{fmtMoney(group.total)}</span>
                              <span className="category-bar-amount-net">{fmtMoney(group.total - groupReimb)}</span>
                            </span>
                          ) : fmtMoney(group.total)}
                        </div>
                        <div className="category-bar-pct">{pct.toFixed(1)}%</div>
                        <div className="category-bar-count">{group.count} txn{group.count !== 1 ? 's' : ''}</div>
                      </div>
                      {isExpanded && group.children && (
                        <div className="category-children">
                          {group.children.map((child) => {
                            const childPct = (child.total / totalSpending) * 100;
                            const childColor = colorOf(child.category);
                            const childReimb = reimbursedByCategory.get(child.category) || 0;
                            const childReimbPct = child.total > 0 ? (childReimb / child.total) * 100 : 0;
                            const childBudget = selectedStatement ? budgetGoals.get(child.category) : undefined;
                            return (
                              <div
                                key={child.category}
                                className="category-bar-row clickable category-child-row"
                                onClick={() => onCategoryClick(child.category)}
                              >
                                <div className="category-bar-label">
                                  <span className="cat-dot" style={{ background: childColor }} />
                                  {child.category}
                                </div>
                                <div className="category-bar-track">
                                  <div className="category-bar-fill" style={{ width: `${(child.total / maxTotal) * 100}%`, background: childColor }}>
                                    {childReimbPct > 0 && (
                                      <div className="category-bar-reimb" style={{ width: `${childReimbPct}%` }} title={blurOn ? undefined : `${fmtMoney(childReimb)} reimbursed`} />
                                    )}
                                  </div>
                                  {childBudget !== undefined && (
                                    <div
                                      className={`budget-marker ${child.total > childBudget ? 'budget-marker--over' : ''}`}
                                      style={{ left: `${Math.min((childBudget / maxTotal) * 100, 100)}%` }}
                                      title={blurOn ? undefined : `Budget: ${fmtMoney(childBudget)}`}
                                    />
                                  )}
                                </div>
                                <div className="category-bar-amount">
                                  {childReimb > 0 ? (
                                    <span className="category-bar-amount-reimb">
                                      <span className="category-bar-amount-original">{fmtMoney(child.total)}</span>
                                      <span className="category-bar-amount-net">{fmtMoney(child.total - childReimb)}</span>
                                    </span>
                                  ) : fmtMoney(child.total)}
                                </div>
                                <div className="category-bar-pct">{childPct.toFixed(1)}%</div>
                                <div className="category-bar-count">{child.count} txn{child.count !== 1 ? 's' : ''}</div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                });
              })()}
            </div>
          </div>

        </>
      )}
    </div>
  );
}

function shortDay(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
}

/** Today as YYYY-MM-DD, on this device's clock */
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * This cycle's purchases from bank alerts, kept out of every total until the month is closed: by uploading
 * its statement, or (once the cycle is over and every purchase is confirmed) by closing it as it is.
 */
function SoFarCard({ total, typical, txns, budgets, periodStart, periodEnd, cardLabel, onOpen, onReview, onUpload, onClose }: {
  total: number;
  /** An average statement's spending, to compare with */
  typical: number;
  txns: TransactionDoc[];
  /** Monthly limits by category or group, for the forecast line */
  budgets?: Map<string, number>;
  periodStart: string;
  periodEnd: string;
  cardLabel?: string;
  onOpen: () => void;
  onReview: () => void;
  onUpload?: () => void;
  onClose: () => Promise<void>;
}) {
  const [closing, setClosing] = useState(false);
  const dialogs = useDialogs();
  const today = todayIso();
  const cycleDays = Math.max(1, daysBetween(periodStart, periodEnd) + 1);
  const dayOf = Math.min(cycleDays, Math.max(1, daysBetween(periodStart, today) + 1));
  const left = Math.max(0, daysBetween(today, periodEnd));
  const ended = today > periodEnd;
  const toReview = txns.filter((t) => !t.confirmed).length;
  const first = txns.reduce((min, t) => (t.transDate < min ? t.transDate : min), txns[0]?.transDate ?? periodStart);
  // Alerts only began partway through this cycle: the total isn't the whole cycle
  const partial = daysBetween(periodStart, first) > 2;
  const spentPct = typical > 0 ? Math.min(100, (total / typical) * 100) : 0;
  const timePct = (dayOf / cycleDays) * 100;
  const ahead = typical > 0 && spentPct > timePct + 5;
  // The month the spending belongs to, by where most of the cycle falls
  const mid = new Date(Date.parse(`${periodStart}T12:00:00`) + (cycleDays / 2) * 86_400_000);
  const monthName = MONTH_NAMES[mid.getMonth()];

  const behind = typical > 0 && spentPct < timePct - 5;
  // For the hover panel: where a usual month would be by today, and where this pace ends up
  const usualByToday = typical * (dayOf / cycleDays);
  const projected = dayOf > 0 ? (total / dayOf) * cycleDays : total;
  // Budgets this pace takes past their limit, once there's a week to go on
  const overBudgets = budgets && !partial && !ended && dayOf >= FORECAST_AFTER_DAYS
    ? budgetForecasts([...budgets].map(([category, limit]) => ({ category, limit })), txns, dayOf, cycleDays, (c) => CHILD_TO_PARENT[c] ?? c)
    : [];
  const paceText = ahead ? 'Ahead of a usual month' : behind ? 'Below a usual month' : 'On pace';

  const close = async () => {
    if (!await dialogs.confirm({
      title: `Close the ${monthName} statement?`,
      body: `Its ${txns.length} purchases join your dashboard totals. You can still upload the statement later to check it.`,
      confirmLabel: 'Close statement',
    })) return;
    setClosing(true);
    try {
      await onClose();
    } catch (err) {
      console.error('Failed to close the statement:', err);
      dialogs.notify('Couldn’t close the statement. Try again.');
      setClosing(false);
    }
  };

  const showPace = typical > 0 && !partial && !ended;
  const daysLeftText = left === 0 ? 'ends today' : `${left} day${left !== 1 ? 's' : ''} left`;
  const tone = ended ? 'ended' : ahead ? 'ahead' : 'on';

  return (
    <section className={`so-far-card so-far-card--${tone}`} aria-label="Current statement">
      <span className={`so-far-live${ended ? '' : ' so-far-live--on'}`} aria-hidden="true" />

      <button
        type="button"
        className="so-far-main"
        onClick={onOpen}
        title={`See this statement's ${txns.length} purchase${txns.length !== 1 ? 's' : ''}. Added from purchase alerts as you spend, and not in your totals until it's closed.`}
      >
        <span className="so-far-label">
          {/* Named by its card (World Elite), not the card numbers; the live dot already says it's the current one */}
          {ended ? `${cardLabel ? `${cardLabel} · ` : ''}${monthName} statement` : cardLabel || 'Current statement'}
          {!showPace && <>{' · '}<span className="so-far-when">{ended ? `ended ${shortDay(periodEnd)}` : daysLeftText}</span></>}
        </span>
        <span className="so-far-amount">
          <strong className="so-far-total money">{fmtMoney(total)}</strong>
        </span>
      </button>

      <div className="so-far-progress">
        {showPace ? (
          <>
            <div className="so-far-progress-text">
              <span>
                <span className="so-far-pace-text">{paceText}</span>
                <span className="so-far-sub"> · {daysLeftText}</span>
              </span>
              {overBudgets.length > 0 && (
                <span
                  className="so-far-over"
                  title={overBudgets.map((f) => `${f.category}: ${fmtDollars(f.projected)} of ${fmtDollars(f.limit)} at this pace`).join('\n')}
                >
                  {overBudgets.length === 1 ? `${overBudgets[0].category} heading over budget` : `${overBudgets.length} budgets heading over`}
                </span>
              )}
            </div>
            <div
              className="so-far-bar"
              role="img"
              aria-label={`${Math.round(spentPct)}% of a usual month spent, day ${dayOf} of ${cycleDays}. ${fmtMoney(projected)} at this pace; a usual month is ${fmtMoney(typical)}.`}
            >
              <span className="so-far-fill" style={{ width: `${spentPct}%` }} />
              <span className="so-far-today" style={{ left: `${timePct}%` }} />
            </div>
            <p className="so-far-stats-line so-far-sub">
              <span>At this pace <span className="money">{fmtMoney(projected)}</span></span>
              <span>Usual month <span className="money">{fmtMoney(typical)}</span></span>
              <span>Usual by now <span className="money">{fmtMoney(usualByToday)}</span></span>
            </p>
          </>
        ) : (
          <span className="so-far-sub">
            {ended
              ? toReview > 0
                ? `Confirm the ${toReview} left, then close it to add it to your totals.`
                : 'Close it to add it to your totals, or upload the bank\u2019s statement to check it first.'
              : partial
                // Only BMO cards have alerts; purchases typed in or read from a screenshot just say when they start
                ? txns.some((t) => t.source === 'alert')
                  ? `Alerts started ${shortDay(first)}, so this isn\u2019t the whole statement.`
                  : `Purchases added from ${shortDay(first)} on, so this isn\u2019t the whole statement.`
                : `${shortDay(periodStart)} to ${shortDay(periodEnd)}`}
          </span>
        )}
      </div>

      <div className="so-far-actions">
        {toReview > 0 ? (
          <button type="button" className="btn btn-sm btn-save so-far-review" onClick={onReview}>
            Review {toReview}
          </button>
        ) : null}
        {ended && (
          <>
            {onUpload && <button type="button" className="btn btn-sm" onClick={onUpload}>Upload statement</button>}
            {/* One primary at a time: Review leads until nothing is left, then Close takes over */}
            <DemoLock><button
              type="button"
              className={`btn btn-sm${toReview > 0 ? '' : ' btn-save'}`}
              disabled={toReview > 0 || closing}
              title={toReview > 0 ? 'Confirm every purchase first' : undefined}
              onClick={close}
            >
              {closing ? 'Closing…' : 'Close statement'}
            </button></DemoLock>
          </>
        )}
      </div>
    </section>
  );
}
