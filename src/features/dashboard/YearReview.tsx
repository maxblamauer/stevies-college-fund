/**
 * Year in review on the dashboard: a "See 2026 in review" link on the year's total, and the recap in a window.
 * The numbers come from functions/src/yearReview.ts, the same code that writes the year-in-review email.
 */
import { useMemo, useState, type ReactNode } from 'react';
import {
  buildYearReview, fixedInMonth, REVIEW_MIN_MONTHS, reviewAmount, type GroupChange, type ReviewSource,
} from '../../../functions/src/yearReview';
import { categoryColor } from '../../lib/appearance';
import { CHILD_TO_PARENT } from '../../lib/categoryGroups';
import { spendingMonth, type MonthBasis, type StatementDates } from '../../lib/spendingMonth';
import type { FixedExpense, IncomeSource } from '../../types';
import { Modal } from '../../components/ui/Modal';
import { incomeInMonth } from '../../lib/fixedExpenses';
import './YearReview.css';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (month: string) => MONTHS[+month.slice(5, 7) - 1];
const dollars = (n: number) => n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });

/** A year can be reviewed once it's over, or from December while it's the current one */
function reviewable(year: string, today: string): boolean {
  return /^\d{4}$/.test(year) && (year < today.slice(0, 4) || (year === today.slice(0, 4) && today.slice(5, 7) === '12'));
}

function changeText(c: GroupChange): ReactNode {
  if (c.before <= 0) return 'new this year';
  const was = <span className="money">{dollars(c.before)}</span>;
  if (c.perMonth <= 0) return <>stopped, was {was}</>;
  return <>{c.perMonth > c.before ? 'up' : 'down'} from {was}</>;
}

export function YearReviewLink({ year: picked, today, statements, txns, incomeSources, fixedExpenses, monthBasis }: {
  /** The year in view */
  year: string;
  today: string;
  statements: (StatementDates & { id: string })[];
  txns: (ReviewSource & { statementId: string; description?: string })[];
  incomeSources: IncomeSource[];
  fixedExpenses: FixedExpense[];
  monthBasis: MonthBasis;
}) {
  const year = reviewable(picked, today) ? picked : null;
  const [open, setOpen] = useState(false);

  const review = useMemo(() => {
    if (!year) return null;
    const monthOf = new Map(statements.map((s) => [s.id, spendingMonth(s, monthBasis)]));
    const lines = txns
      .map((t) => ({ month: monthOf.get(t.statementId) ?? '', group: CHILD_TO_PARENT[t.category] ?? t.category, description: t.description ?? '', amount: reviewAmount(t) }))
      .filter((l) => l.month && l.amount !== 0);
    return buildYearReview({
      year,
      lines,
      incomeIn: incomeSources.length ? (m) => incomeSources.reduce((s, src) => s + incomeInMonth(src, m), 0) : undefined,
      fixedIn: (m) => fixedInMonth(fixedExpenses, m),
    });
  }, [year, statements, txns, incomeSources, fixedExpenses, monthBasis]);

  if (!year || !review || review.months < REVIEW_MIN_MONTHS) return null;
  const top = review.groups[0]?.total ?? 0;
  const left = review.leftOver;

  return (
    <>
      <button type="button" className="yr-link" onClick={() => setOpen(true)}>
        See {year} in review <span aria-hidden="true">→</span>
      </button>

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
