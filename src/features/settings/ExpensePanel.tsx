import { DemoLock } from '../../components/ui/Locked';
import { Modal } from '../../components/ui/Modal';
import type { FixedExpense } from '../../types';
import { expenseAmounts, expenseStatus, prevMonth } from '../../lib/fixedExpenses';
import { payMoney } from '../../lib/paystub';

interface Props {
  e: FixedExpense & { id: string };
  onClose: () => void;
  onEdit: () => void;
  onRemove: () => void;
}

const monthLabel = (key: string) => new Date(+key.slice(0, 4), +key.slice(5, 7) - 1, 1).toLocaleDateString('en-CA', { month: 'short', year: 'numeric' });
const range = (from: string, to: string | null) => (to === null ? `Since ${monthLabel(from)}` : from === to ? monthLabel(from) : `${monthLabel(from)} to ${monthLabel(to)}`);

/**
 * One fixed expense, like a person's pay panel: what it costs now, then each amount it has had, newest first,
 * on a timeline. Editing and removing happen from here.
 */
export function ExpensePanel({ e, onClose, onEdit, onRemove }: Props) {
  const amounts = expenseAmounts(e);
  const last = e.endDate ? e.endDate.slice(0, 7) : null;
  const status = expenseStatus(e);
  // Each amount with the months it covered, newest first, and how it compares with the one before
  const entries = amounts.map((a, i) => {
    const until = i < amounts.length - 1 ? prevMonth(amounts[i + 1].from) : last;
    const before = i > 0 ? amounts[i - 1].amount : null;
    const diff = before === null ? null : a.amount - before;
    const detail = diff === null ? 'First payment' : diff === 0 ? 'Same as before' : `${diff > 0 ? 'Up' : 'Down'} ${payMoney(Math.abs(diff))} a month`;
    return { key: a.from, when: range(a.from, until), title: `${payMoney(a.amount)} a month`, detail };
  }).reverse();

  return (
    <Modal open onClose={onClose} title={e.label} panelClassName="pay-panel">
      <div className="pay-panel-head">
        <p className="pay-panel-total">
          <span className="money">{payMoney(e.amount)}</span>
          <span className="pay-panel-muted"> {status === 'ended' ? 'a month, last paid' : 'a month'}</span>
        </p>
        <p className="pay-panel-muted expense-panel-meta">
          <span className="category-badge">{e.category}</span>
          {status === 'ended' && <span className="status-badge category-badge">Ended {monthLabel(last!)}</span>}
          {status === 'ending' && <span className="status-badge unconfirmed-badge">Ends {monthLabel(last!)}</span>}
          {status === 'planned' && <span className="status-badge reimbursed-badge">Starts {monthLabel(e.startDate.slice(0, 7))}</span>}
        </p>
        <div className="pay-add">
          <button type="button" className="btn btn-xs" onClick={onEdit}>Edit</button>
        </div>
      </div>

      <div className="pay-timeline">
        <section className={`pay-group${status === 'current' || status === 'ending' ? ' is-current' : ''}`}>
          <header className="pay-group-head">
            <span className="pay-dot" aria-hidden />
            <span className="pay-group-title">Amounts</span>
            {(status === 'current' || status === 'ending') && <span className="status-badge confirmed-badge">Current</span>}
            {status === 'ended' && <span className="status-badge category-badge">Paid off or cancelled</span>}
          </header>
          <p className="pay-group-meta">{range(amounts[0].from, last)}</p>
          <ol className="pay-entries">
            {last && (
              <li className="pay-entry is-auto">
                <span className="pay-entry-when">{monthLabel(last)}</span>
                <span className="pay-entry-body"><span className="pay-entry-title">Last payment</span></span>
                <span className="pay-entry-actions" />
              </li>
            )}
            {entries.map((x) => (
              <li key={x.key} className="pay-entry">
                <span className="pay-entry-when">{x.when}</span>
                <span className="pay-entry-body">
                  <span className="pay-entry-title money">{x.title}</span>
                  <span className="pay-entry-detail money">{x.detail}</span>
                </span>
                <span className="pay-entry-actions">
                  <button type="button" className="pay-link" onClick={onEdit}>Edit</button>
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <div className="pay-panel-foot">
        <DemoLock><button type="button" className="btn btn-xs btn-remove" onClick={onRemove}>Remove {e.label}</button></DemoLock>
      </div>
    </Modal>
  );
}
