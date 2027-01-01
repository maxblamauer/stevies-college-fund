/**
 * Trends: how is our spending changing?
 * Months stacked by category, this month against the usual, and a month-by-category grid
 * that stands in for the category breakdown.
 */
import { categoryColor } from '../../../lib/appearance';
import { PARENT_CATEGORIES } from '../../../lib/categoryGroups';
import { BudgetBars, CardRows, CategoryGrid, DiffBars, Legend, RankBars, StackedColumns, type BudgetRow, type Series } from './charts';
import { groupOf, merchantTotals, money0, type ViewData, merchantFocus } from './data';
import { merchantNamer } from '../../../lib/merchantNames';

const STACK_GROUPS = 6;

export function TrendsView({ data }: { data: ViewData }) {
  const { txns, periods, selectedStatement, fmt, onCategoryClick } = data;
  // Clicking a month sets the statement filter, so the filter and the charts always agree
  const { focusIndex } = data;
  const latest = periods.length - 1;
  const labels = periods.map((p) => p.label);
  const periodOf = new Map<string, number>();
  periods.forEach((p, i) => p.statementIds.forEach((id) => periodOf.set(id, i)));

  // Group × month totals
  const byGroup = new Map<string, number[]>();
  for (const t of txns) {
    const i = periodOf.get(t.statementId);
    if (i === undefined) continue;
    const g = groupOf(t.category);
    if (!byGroup.has(g)) byGroup.set(g, periods.map(() => 0));
    byGroup.get(g)![i] += t.amount;
  }
  const groups = [...byGroup.entries()]
    .map(([name, values]) => ({ name, values, total: values.reduce((a, b) => a + b, 0), color: categoryColor(name) }))
    .sort((a, b) => b.total - a.total);

  // Columns stack what was spent. Money back with no purchases of its own (cashback) stays out of the bands,
  // or it would cancel out the "more" band; the chart hatches it at the top of its month instead.
  const stackable = groups.filter((g) => g.total > 0);
  const top = stackable.slice(0, STACK_GROUPS);
  const rest = stackable.slice(STACK_GROUPS);
  const series: Series[] = [...top];
  if (rest.length) {
    series.push({
      name: `${rest.length} more`,
      color: categoryColor('Other'),
      values: periods.map((_, i) => rest.reduce((s, g) => s + g.values[i], 0)),
    });
  }

  const focus = periods[focusIndex];
  const prev = focusIndex > 0 ? periods[focusIndex - 1] : null;
  const others = periods.filter((_, i) => i !== focusIndex);
  const avgMonth = periods.reduce((s, p) => s + p.total, 0) / Math.max(periods.length, 1);
  const highest = periods.reduce((m, p) => (p.total > m.total ? p : m), periods[0]);
  const change = prev && prev.total > 0 ? ((focus.total - prev.total) / prev.total) * 100 : null;

  // This month against the average of the other months, per group
  const diffRows = groups
    .map((g) => ({
      name: g.name,
      color: g.color,
      value: g.values[focusIndex],
      usual: others.length ? (g.total - g.values[focusIndex]) / others.length : 0,
    }))
    .filter((r) => r.value > 0 || r.usual > 0)
    .sort((a, b) => Math.abs(b.value - b.usual) - Math.abs(a.value - a.usual))
    .slice(0, 8);
  const riser = diffRows.filter((r) => r.value > r.usual).sort((a, b) => b.value - b.usual - (a.value - a.usual))[0];

  // Where the focus month went, by store, with how that store compares to its usual month
  const focusIds = new Set(focus.statementIds);
  const focusTxns = txns.filter((t) => focusIds.has(t.statementId));
  // These cards are about the focus month, so their clicks open that month in Transactions
  const focusStatement = focus?.statementIds[0];
  const openInMonth = (category: string) => data.onOpen({ category, statement: focusStatement });
  const nameOf = merchantNamer(txns);
  const merchants = merchantTotals(focusTxns, nameOf);
  const allMerchants = new Map(merchantTotals(txns, nameOf).map((m) => [m.name, m]));
  // Refunded in full: named under the list instead of ranking at $0
  const spentAt = merchants.filter((m) => m.total > 0.5);
  const refundedInFull = merchants.filter((m) => m.total <= 0.5);
  const merchantRows = spentAt.slice(0, 8).map((m) => {
    const usual = others.length ? ((allMerchants.get(m.name)?.total ?? m.total) - m.total) / others.length : 0;
    const visits = `${m.count} ${m.count === 1 ? 'visit' : 'visits'}`;
    const refund = m.refunded > 0.5 ? `, ${money0(m.refunded)} refunded` : '';
    const vs = others.length ? (usual < 1 ? ', not usual' : `, usually ${money0(usual)}`) : '';
    return { name: m.name, value: m.total, refunded: m.refunded, color: categoryColor(groupOf(m.category)), note: visits + refund + vs, onSelect: () => data.onOpen({ merchant: merchantFocus(focusTxns, nameOf, m.name), statement: focusStatement }) };
  });

  // Budget goals against the focus month. A goal can be set on a group or on one category.
  const budgetRows: BudgetRow[] = [...data.budgetGoals]
    .filter(([, budget]) => budget > 0)
    .map(([name, budget]) => {
      const isGroup = name in PARENT_CATEGORIES;
      const actual = focusTxns.filter((t) => (isGroup ? groupOf(t.category) === name : t.category === name)).reduce((s, t) => s + t.amount, 0);
      return { name, budget, actual, color: categoryColor(groupOf(name)) };
    })
    .sort((a, b) => b.actual / b.budget - a.actual / a.budget);
  const overCount = budgetRows.filter((r) => r.actual > r.budget).length;

  const avgCard = (
    <section key="avg" className="chart-card vz-card">
      <h3>{focus.longLabel} against your average</h3>
      <p className="vz-sub">
        {others.length ? `Compared with the other ${others.length} month${others.length === 1 ? '' : 's'}. Bars to the right mean more than usual.` : 'Upload another month to compare.'}
      </p>
      {others.length > 0 && <DiffBars rows={diffRows} onSelect={openInMonth} />}
    </section>
  );
  // Under a short budget list the merchants read as one ranked column, so the two sides end together
  const stackBudget = budgetRows.length > 0 && budgetRows.length <= 3;
  const merchantsCard = (
    <section key="merchants" className="chart-card vz-card">
      <h3>Top merchants: {focus.longLabel}</h3>
      <p className="vz-sub">{merchants.length} merchants this month. Select one to see its category.</p>
      <RankBars rows={merchantRows} fmt={fmt} ordered={stackBudget} />
      {refundedInFull.length > 0 && (
        <p className="vz-foot">
          Refunded in full: {refundedInFull.map((m) => `${m.name} (${money0(m.refunded)})`).join(', ')}
        </p>
      )}
    </section>
  );
  const budgetCard = (
    <section key="budget" className="chart-card vz-card vz-card--fill">
      <h3>Budget: {focus.longLabel}</h3>
      <p className="vz-sub">
        {overCount
          ? `${overCount} of ${budgetRows.length} budgets ran over.`
          : budgetRows.length === 1 ? 'Came in under budget.' : `All ${budgetRows.length} budgets came in under.`}{' '}
        The line marks the budget.
      </p>
      <BudgetBars rows={budgetRows} fmt={fmt} onSelect={openInMonth} />
    </section>
  );

  return (
    <div className="vz-view">
      <div className="vz-stats">
        <div className="vz-stat">
          <span className="vz-stat-label">{selectedStatement ? focus.longLabel : `Latest: ${focus.longLabel}`}</span>
          <span className="vz-stat-value money">{fmt(focus.total)}</span>
          {change !== null && prev && (
            <span className="vz-stat-sub" style={{ color: change <= 0 ? 'var(--green)' : 'var(--red)' }}>
              {change > 0 ? '+' : ''}{change.toFixed(1)}% vs {prev.label}
            </span>
          )}
          {focus.refunds > 0.5 && <span className="vz-stat-sub money">After {money0(focus.refunds)} in refunds</span>}
        </div>
        <div className="vz-stat">
          <span className="vz-stat-label">Monthly average</span>
          <span className="vz-stat-value money">{fmt(avgMonth)}</span>
          <span className="vz-stat-sub">across {periods.length} month{periods.length === 1 ? '' : 's'}</span>
        </div>
        <div className="vz-stat">
          <span className="vz-stat-label">Highest month</span>
          <span className="vz-stat-value">{highest.label}</span>
          <span className="vz-stat-sub money">{fmt(highest.total)}</span>
        </div>
        <div className="vz-stat">
          <span className="vz-stat-label">Biggest rise in {focus.label}</span>
          <span className="vz-stat-value">{riser ? riser.name : 'None'}</span>
          <span className={`vz-stat-sub${riser ? ' money' : ''}`}>{riser ? `${money0(riser.value - riser.usual)} over its average` : 'Every category at or under its average'}</span>
        </div>
      </div>

      <section className="chart-card vz-card">
        <div className="vz-card-head">
          <div>
            <h3>Spending by month</h3>
            <p className="vz-sub">Each column split by category. Select a month to see it below.</p>
          </div>
          <Legend items={series} />
        </div>
        {selectedStatement && focusIndex !== latest && (
          <div className="vz-picked">
            <span>Showing {focus.longLabel} below</span>
            <button type="button" className="btn btn-sm" onClick={() => data.onPick(null)}>Back to {periods[latest].label}</button>
          </div>
        )}
        <StackedColumns labels={labels} series={series} net={periods.map((p) => p.total)} selected={focusIndex} fmt={fmt} onSelect={(i) => data.onPick(i === latest ? null : i)} height={320} />
      </section>

      {/* A short budget list fills the space under the comparison; a long one gets its own row */}
      {stackBudget ? (
        <div className="vz-row vz-row--2">
          <div className="vz-col">
            {avgCard}
            {budgetCard}
          </div>
          {merchantsCard}
        </div>
      ) : (
        <CardRows cards={[avgCard, merchantsCard, budgetRows.length > 0 && budgetCard]} />
      )}

      <section className="chart-card vz-card">
        <h3>Month by month</h3>
        <p className="vz-sub">Darker cells are each category's bigger months. Select a category to see its transactions.</p>
        <CategoryGrid labels={labels} rows={groups} selected={focusIndex} onSelect={onCategoryClick} fmt={fmt} />
      </section>
    </div>
  );
}
