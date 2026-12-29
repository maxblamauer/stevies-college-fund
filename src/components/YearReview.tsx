/**
 * Year in review on the dashboard: a small card in December and January, and the recap in a window.
 * The numbers come from functions/src/yearReview.ts, the same code that writes the year-in-review email.
 */
import { useMemo, useState } from 'react';
import {
  amountInMonth, buildYearReview, fixedInMonth, REVIEW_MIN_MONTHS, reviewAmount, type GroupChange, type ReviewSource,
} from '../../functions/src/yearReview';
import { categoryColor } from '../lib/appearance';
import { CHILD_TO_PARENT } from '../lib/categoryGroups';
import { spendingMonth, type MonthBasis, type StatementDates } from '../lib/spendingMonth';
import type { FixedExpense, IncomeSource } from '../types';
import { Modal } from './ui/Modal';
import './YearReview.css';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (month: string) => MONTHS[+month.slice(5, 7) - 1];
const dollars = (n: number) => n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });
const hiddenKey = (year: string) => `yearReviewHidden:${year}`;

/** December shows this year; January still shows the one just ended */
function reviewYear(today: string): string | null {
  const m = +today.slice(5, 7);
  if (m === 12) return today.slice(0, 4);
  if (m === 1) return String(+today.slice(0, 4) - 1);
  return null;
}

function changeText(c: GroupChange): string {
  if (c.before <= 0) return 'new this year';
  if (c.perMonth <= 0) return `stopped, was ${dollars(c.before)}`;
  return `${c.perMonth > c.before ? 'up' : 'down'} from ${dollars(c.before)}`;
}

export function YearReviewCard({ today, statements, txns, incomeSources, fixedExpenses, monthBasis }: {
  today: string;
  statements: (StatementDates & { id: string })[];
  txns: (ReviewSource & { statementId: string; description?: string })[];
  incomeSources: IncomeSource[];
  fixedExpenses: FixedExpense[];
  monthBasis: MonthBasis;
}) {
  const year = reviewYear(today);
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(() => (year ? localStorage.getItem(hiddenKey(year)) === '1' : true));

  const review = useMemo(() => {
    if (!year) return null;
    const monthOf = new Map(statements.map((s) => [s.id, spendingMonth(s, monthBasis)]));
    const lines = txns
      .map((t) => ({ month: monthOf.get(t.statementId) ?? '', group: CHILD_TO_PARENT[t.category] ?? t.category, description: t.description ?? '', amount: reviewAmount(t) }))
      .filter((l) => l.month && l.amount !== 0);
    return buildYearReview({
      year,
      lines,
      incomeIn: incomeSources.length ? (m) => incomeSources.reduce((s, src) => s + amountInMonth(src, m), 0) : undefined,
      fixedIn: (m) => fixedInMonth(fixedExpenses, m),
    });
  }, [year, statements, txns, incomeSources, fixedExpenses, monthBasis]);

  if (!year || !review || hidden || review.months < REVIEW_MIN_MONTHS) return null;

  const hide = () => {
    localStorage.setItem(hiddenKey(year), '1');
    setHidden(true);
  };
  const top = review.groups[0]?.total ?? 0;
  const left = review.leftOver;

  return (
    <>
      <section className="yr-card" aria-label={`${year} in review`}>
        <div className="yr-card-text">
          <span className="yr-card-title">Your {year} in review</span>
          <span className="yr-card-sub">
            <span className="money">{dollars(review.spent)}</span> over {review.months} months
            {review.stores[0] && <> · most at {review.stores[0].name}</>}
          </span>
        </div>
        <div className="yr-card-actions">
          <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>See the year</button>
          <button type="button" className="yr-card-hide" onClick={hide} aria-label="Hide the year in review">Hide</button>
        </div>
      </section>

      <Modal open={open} onClose={() => setOpen(false)} title={`Your ${year} in review`} panelClassName="yr-panel">
        <div className="yr-body">
          <div className="yr-hero">
            <strong className="yr-total money">{dollars(review.spent)}</strong>
            <span className="yr-muted">on the cards · {review.purchases.toLocaleString('en-CA')} purchases over {review.months} months</span>
          </div>

          <dl className="yr-stats">
            <div><dt>A month on average</dt><dd className="money">{dollars(review.average)}</dd></div>
            {review.busiest && <div><dt>Busiest · {monthName(review.busiest.month)}</dt><dd className="money">{dollars(review.busiest.total)}</dd></div>}
            {review.quietest && <div><dt>Quietest · {monthName(review.quietest.month)}</dt><dd className="money">{dollars(review.quietest.total)}</dd></div>}
            {left && (
              <div>
                <dt>{left.total >= 0 ? 'Left over' : 'Short'} after bills</dt>
                <dd className={`money ${left.total >= 0 ? 'yr-good' : 'yr-bad'}`}>{dollars(Math.abs(left.total))}</dd>
              </div>
            )}
          </dl>

          <h3 className="yr-h">Where it went</h3>
          <ul className="yr-groups">
            {review.groups.map((g) => (
              <li key={g.name}>
                <span className="yr-row"><span>{g.name}</span><span className="money">{dollars(g.total)}</span></span>
                <span className="yr-bar"><span style={{ width: `${top > 0 ? Math.max(2, (g.total / top) * 100) : 0}%`, background: categoryColor(g.name) }} /></span>
              </li>
            ))}
          </ul>

          <h3 className="yr-h">Top stores</h3>
          <ol className="yr-list">
            {review.stores.map((s) => (
              <li key={s.name}>
                <span>{s.name} <span className="yr-muted">· {s.count} visit{s.count === 1 ? '' : 's'}</span></span>
                <span className="money">{dollars(s.total)}</span>
              </li>
            ))}
          </ol>

          {review.changes.length > 0 && (
            <>
              <h3 className="yr-h">Biggest changes from {+year - 1}</h3>
              <ul className="yr-list">
                {review.changes.map((c) => (
                  <li key={c.name}>
                    <span>{c.name} <span className="yr-muted">· {changeText(c)}</span></span>
                    <span className={c.perMonth > c.before ? 'yr-bad' : 'yr-good'}><span className="money">{dollars(c.perMonth)}</span>/mo</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </Modal>
    </>
  );
}
