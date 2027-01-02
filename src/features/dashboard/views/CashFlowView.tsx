/**
 * Cash flow: where does our income go?
 * Income − fixed bills − card spending = left over, drawn as one flow, then month by month.
 */
import { useState } from 'react';
import { NeedsMore } from '../../../components/ui/Locked';
import { categoryColor } from '../../../lib/appearance';
import stevieMark from '../../../assets/stevie-logo-mark-sm.png';
import { CardRows, FlowList, Sankey, SignedColumns, type FlowLink, type FlowNode } from './charts';
import { findRecurring, groupOf, groupTotals, money0, shortDate, type ViewData, merchantFocus } from './data';
import { fixedForMonth, incomeInMonth } from '../../../lib/fixedExpenses';
import { merchantNamer } from '../../../lib/merchantNames';

/** Fixed bills stay neutral: the scheme's own muted grey */
const FIXED_COLOR = 'var(--text-muted)';
const CARD_COLOR = 'var(--chart-accent)';
const LEFT_COLOR = 'var(--green)';
const SHORT_COLOR = 'var(--red)';
const MAX_ITEMS = 5;
const monthOf = (iso: string | null) => (iso ? shortDate(iso).split(' ')[0] : '');

export function CashFlowView({ data }: { data: ViewData }) {
  const { txns, periods, incomeSources, fixedExpenses, fmt } = data;
  const { focusIndex } = data;
  // All statements shows the whole year; picking a statement shows that month
  const yearly = !data.selectedStatement && periods.length > 1;
  const focus = periods[focusIndex];
  const scope = yearly ? periods : [focus];
  const months = scope.length;
  const periodLabel = yearly ? data.yearLabel : focus.longLabel;

  // Income by person over the months shown, using what each person earned in that month
  const incomeIn = (key: string) => incomeSources.reduce((s, src) => s + incomeInMonth(src, key), 0);
  const people = new Map<string, number>();
  for (const p of scope) for (const s of incomeSources) people.set(s.person || 'Income', (people.get(s.person || 'Income') ?? 0) + incomeInMonth(s, p.key));
  const income = [...people.values()].reduce((a, b) => a + b, 0);
  const incomeChanged = new Set(scope.map((p) => Math.round(incomeIn(p.key)))).size > 1;

  const fixedOf = (key: string) => fixedForMonth(fixedExpenses, key);
  // Each bill added up over the months shown
  const fixedByLabel = new Map<string, number>();
  for (const p of scope) for (const e of fixedOf(p.key)) fixedByLabel.set(e.label, (fixedByLabel.get(e.label) ?? 0) + e.amount);
  const fixedItems = [...fixedByLabel].map(([label, amount]) => ({ label, amount })).sort((a, b) => b.amount - a.amount);
  const fixed = fixedItems.reduce((s, e) => s + e.amount, 0);
  const card = scope.reduce((s, p) => s + p.total, 0);
  const refunds = scope.reduce((s, p) => s + p.refunds, 0);
  const left = income - fixed - card;
  const leftByMonth = periods.map((p) => incomeIn(p.key) - fixedOf(p.key).reduce((s, e) => s + e.amount, 0) - p.total);
  const incomeAll = periods.reduce((s, p) => s + incomeIn(p.key), 0);
  const keptPct = income > 0 ? (left / income) * 100 : 0;
  const avgKept = incomeAll > 0 ? (leftByMonth.reduce((a, b) => a + b, 0) / incomeAll) * 100 : 0;

  // Card spending by category group: the top few, then the rest together
  const groups = groupTotals(txns, new Set(scope.flatMap((p) => p.statementIds)));
  const topGroups = groups.slice(0, MAX_ITEMS);
  // The rest is whatever the top few leave of the card total, so money back with no purchases of its own
  // (cashback, which no band shows) comes off here and the bands add up to what flowed in
  const restGroups = Math.max(0, card - topGroups.reduce((s, g) => s + g.total, 0));
  const cardParts = [
    ...topGroups.map((g) => ({ name: g.name, value: g.total, color: categoryColor(g.name), onSelect: () => data.onOpen({ category: g.name }) })),
    ...(restGroups >= 0.5 ? [{ name: 'Everything else', value: restGroups, color: categoryColor('Other') }] : []),
  ];
  const fixedTop = fixedItems.slice(0, MAX_ITEMS - 1);
  const fixedRest = fixedItems.slice(MAX_ITEMS - 1).reduce((s, e) => s + e.amount, 0);
  const fixedParts = [
    ...fixedTop.map((e) => ({ name: e.label, value: e.amount })),
    ...(fixedRest > 0 ? [{ name: `${fixedItems.length - fixedTop.length} more bills`, value: fixedRest }] : []),
  ];

  // The flow: income → fixed bills / card spending / left over → bills and categories.
  // Income is one pot: who earned it is in the summary above, since a person's band can't be traced to a bill.
  const nodes: FlowNode[] = [];
  const links: FlowLink[] = [];
  nodes.push({ id: 'income', label: 'Income', column: 0, color: 'var(--text-muted)' });
  if (left < 0) nodes.push({ id: 'short', label: 'Shortfall', column: 0, color: SHORT_COLOR });
  // Income pays the fixed bills first, then the card; a shortfall covers the rest
  const incomeToFixed = Math.min(fixed, income);
  const incomeToCard = Math.min(card, Math.max(income - fixed, 0));
  if (fixed > 0) {
    nodes.push({ id: 'fixed', label: 'Fixed bills', column: 1, color: FIXED_COLOR, strong: true });
    links.push({ from: 'income', to: 'fixed', value: incomeToFixed });
    if (fixed > incomeToFixed) links.push({ from: 'short', to: 'fixed', value: fixed - incomeToFixed });
  }
  nodes.push({ id: 'card', label: 'Card spending', column: 1, color: CARD_COLOR, strong: true });
  links.push({ from: 'income', to: 'card', value: incomeToCard });
  if (card > incomeToCard) links.push({ from: 'short', to: 'card', value: card - incomeToCard });
  if (left > 0) {
    nodes.push({ id: 'left', label: 'Left over', column: 1, color: LEFT_COLOR, strong: true });
    links.push({ from: 'income', to: 'left', value: left });
  }
  fixedParts.forEach((p, i) => {
    nodes.push({ id: `f:${i}`, label: p.name, column: 2, color: FIXED_COLOR });
    links.push({ from: 'fixed', to: `f:${i}`, value: p.value });
  });
  cardParts.forEach((p, i) => {
    nodes.push({ id: `c:${i}`, label: p.name, column: 2, color: p.color, onSelect: 'onSelect' in p ? p.onSelect : undefined });
    links.push({ from: 'card', to: `c:${i}`, value: p.value });
  });
  // What's left over flows into Stevie's college fund
  if (left > 0) {
    nodes.push({ id: 'stevie', label: "Stevie's college fund", column: 2, color: LEFT_COLOR, badge: stevieMark });
    links.push({ from: 'left', to: 'stevie', value: left });
  }
  const flowTotal = Math.max(income, fixed + card);

  // Charges that come back every month on the card, like subscriptions and phone bills
  const recurring = findRecurring(txns, periods, focusIndex);
  const recurringNamer = merchantNamer(txns);
  const [showAllRecurring, setShowAllRecurring] = useState(false);
  const activeRecurring = recurring.filter((r) => r.status !== 'stopped');
  const stoppedCount = recurring.length - activeRecurring.length;
  // Stopped ones (probably cancelled) aren't counted in what they cost
  const recurringMonthly = activeRecurring.reduce((s, r) => s + r.amount, 0);
  const shownRecurring = showAllRecurring ? recurring : recurring.slice(0, 8);
  const statusText = (r: (typeof recurring)[number]) =>
    r.status === 'stopped'
      ? 'Stopped?'
      : r.status === 'new'
      ? 'New'
      : r.status === 'up'
        ? `Up $${(r.last - r.previous).toFixed(2)} since ${monthOf(r.changedOn)}`
        : r.status === 'down'
          ? `Down $${(r.previous - r.last).toFixed(2)} since ${monthOf(r.changedOn)}`
          : null;

  const dollars = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString('en-CA')}`;
  const earners = [...people].sort((a, b) => b[1] - a[1]).map(([p, v]) => `${p} ${money0(v)}`).join(', ');

  return (
    <div className="vz-view">
      <div className="vz-stats">
        <div className="vz-stat">
          <span className="vz-stat-label">Income</span>
          <span className={`vz-stat-value${income > 0 ? ' money' : ''}`}>{income > 0 ? dollars(income) : 'Not set'}</span>
          <span className={`vz-stat-sub${income > 0 && people.size > 1 ? ' money' : ''}`}>{income > 0 ? (people.size > 1 ? earners : yearly ? `${months} months${incomeChanged ? ', with earlier amounts' : ''}` : 'a month') : data.onEditPlan
            ? <button type="button" className="vz-link" onClick={data.onEditPlan}>Add income</button>
            : 'Add it under Settings'}</span>
        </div>
        <div className="vz-stat">
          <span className="vz-stat-label"><span className="vz-dot" style={{ background: FIXED_COLOR }} />Fixed bills</span>
          <span className="vz-stat-value money">{dollars(fixed)}</span>
          <span className="vz-stat-sub">{fixedItems.length} bill{fixedItems.length === 1 ? '' : 's'}{income > 0 ? `, ${Math.round((fixed / income) * 100)}% of income` : ''}</span>
        </div>
        <div className="vz-stat">
          <span className="vz-stat-label"><span className="vz-dot" style={{ background: CARD_COLOR }} />Card spending</span>
          <span className="vz-stat-value money">{dollars(card)}</span>
          <span className={`vz-stat-sub${refunds > 0.5 ? ' money' : ''}`}>{refunds > 0.5 ? `After ${money0(refunds)} in refunds` : periodLabel}</span>
        </div>
        {income > 0 ? (
          <div className="vz-stat">
            <span className="vz-stat-label"><span className="vz-dot" style={{ background: left >= 0 ? LEFT_COLOR : SHORT_COLOR }} />{left >= 0 ? 'Left over' : 'Short by'}</span>
            <span className="vz-stat-value money" style={{ color: left >= 0 ? 'var(--green)' : 'var(--red)' }}>{dollars(left)}</span>
            <span className="vz-stat-sub">
              {yearly ? (left >= 0 ? `Kept ${keptPct.toFixed(0)}% of income over ${months} months` : `Over income across ${months} months`) : `${left >= 0 ? `Kept ${keptPct.toFixed(0)}% of income` : 'Over income this month'}${periods.length > 1 ? (left >= 0 ? `, ${avgKept.toFixed(0)}% on average` : `, usually ${avgKept.toFixed(0)}% kept`) : ''}`}
            </span>
          </div>
        ) : (
          <div className="vz-stat">
            <span className="vz-stat-label">Bills and card together</span>
            <span className="vz-stat-value money">{dollars(fixed + card)}</span>
            <span className="vz-stat-sub">{periodLabel}</span>
          </div>
        )}
      </div>

      <section className="chart-card vz-card">
        <div className="vz-card-head">
          <div>
            <h3>Where the money went: {periodLabel}</h3>
            <p className="vz-sub"><span className="vz-only-wide-inline">Band widths show amounts. </span>{yearly ? 'Select a month below to see just that month.' : ''}</p>
          </div>
          {data.onEditPlan && (
            <button type="button" className="vz-link vz-edit-plan" onClick={data.onEditPlan}>Edit income</button>
          )}
        </div>
        {income > 0 && (
          <div className="vz-only-wide">
            <Sankey nodes={nodes} links={links} total={flowTotal} height={360} fmt={fmt} />
          </div>
        )}
        <div className={income > 0 ? 'vz-only-narrow' : undefined}>
          {income > 0 ? (
            <FlowList
              title={<>Income of <span className="vz-money">{money0(income)}</span></>}
              total={Math.max(income, fixed + card)}
              fmt={fmt}
              groups={[
                { name: 'Fixed bills', value: fixed, color: FIXED_COLOR, children: fixedParts },
                { name: 'Card spending', value: card, color: CARD_COLOR, children: cardParts },
                ...(left > 0 ? [{ name: 'Left over', value: left, color: LEFT_COLOR }] : []),
              ]}
            />
          ) : (
            <FlowList
              title={<>Card spending of <span className="vz-money">{money0(card)}</span></>}
              total={card}
              fmt={fmt}
              groups={cardParts}
            />
          )}
        </div>
      </section>

      <CardRows cards={[
        recurring.length > 0 && (
          <section key="recurring" className="chart-card vz-card">
            <h3>Recurring charges</h3>
            <p className="vz-sub">
              {activeRecurring.length} charge{activeRecurring.length === 1 ? '' : 's'} that come back every month, about <span className="vz-money">{money0(recurringMonthly)}</span> a month
              or <span className="vz-money">{money0(recurringMonthly * 12)}</span> a year together
              {stoppedCount > 0 && `, plus ${stoppedCount} that seem to have stopped`}
            </p>
            <ul className="vz-rows vz-rows--lined vz-rows--wide">
              {shownRecurring.map((r) => (
                <li key={r.name}>
                  <button type="button" className="vz-purchase vz-link" onClick={() => data.onOpen({ merchant: merchantFocus(txns, recurringNamer, r.name, ' ') })}>
                    <span className="vz-dot" style={{ background: categoryColor(groupOf(r.category)) }} />
                    <span>
                      <span className="vz-purchase-name">
                        {r.name}
                        {statusText(r) && <span className={`vz-tag${r.status === 'up' ? ' vz-tag--up' : ''}`}>{statusText(r)}</span>}
                      </span>
                      <span className="vz-purchase-meta">
                        {r.months} months, last on {shortDate(r.lastDate)}{r.inFocus || yearly ? '' : `, not charged in ${focus.label}`}
                      </span>
                    </span>
                  </button>
                  <span className="vz-num money">{fmt(r.last)}</span>
                </li>
              ))}
            </ul>
            {recurring.length > 8 && (
              <p className="vz-foot">
                <button type="button" className="vz-foot-toggle" onClick={() => setShowAllRecurring((v) => !v)}>
                  {showAllRecurring ? 'Show fewer' : `Show all ${recurring.length}`}
                </button>
              </p>
            )}
          </section>
        ),
      ]} />

      <section className="chart-card vz-card">
        <h3>Left over each month</h3>
        <p className="vz-sub">Income minus fixed bills and card spending.{income > 0 ? ' Select a month to see its flow above, or select it again for the year.' : ''}</p>
        {income > 0 ? (
          <SignedColumns
            labels={periods.map((p) => p.label)}
            values={leftByMonth}
            selected={yearly ? -1 : focusIndex}
            fmt={(n) => money0(n)}
            height={260}
            onSelect={(i) => data.onPick(!yearly && i === focusIndex ? null : i)}
          />
        ) : (
          // Without pay there's nothing to be left over from: the bills and card spending stand in, greyed
          <NeedsMore
            note="Add your pay to see what’s left each month"
            action={data.onEditPlan && <button type="button" className="btn btn-sm btn-save" onClick={data.onEditPlan}>Add your pay</button>}
          >
            <SignedColumns
              labels={periods.map((p) => p.label)}
              values={periods.map((p) => p.total + fixedOf(p.key).reduce((s, e) => s + e.amount, 0))}
              selected={-1}
              fmt={(n) => money0(n)}
              height={260}
              onSelect={() => {}}
            />
          </NeedsMore>
        )}
      </section>
    </div>
  );
}
