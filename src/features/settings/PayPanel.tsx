import { DemoLock } from '../../components/ui/Locked';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import type { IncomeSource } from '../../types';
import { FREQUENCY_LABELS, historyStartMonth, type IncomeChange, type Paystub } from '../../../functions/src/payroll';
import { incomeInMonth } from '../../lib/fixedExpenses';
import { nextPay, payDay, payMoney } from '../../lib/paystub';
import { timelineGroups, type TimelineEntry, type TimelineGroup } from '../../lib/payHistory';
import { todayIso } from '../../lib/cycle';

type ChangeKind = IncomeChange['kind'];

interface Props {
  inc: IncomeSource & { id: string };
  onClose: () => void;
  /** Left out when the household can't use Claude, which reads paystubs: then no paystub options show */
  onUploadPaystub?: () => void;
  /** Add the role or job start date to a paystub already saved */
  onEditStub: (stub: Paystub) => void;
  /** Record a new change of this kind, or edit one */
  onChange: (kind: ChangeKind, initial?: IncomeChange) => void;
  onUndo: (change: IncomeChange, text: string) => void;
  /** The typed-in monthly amounts */
  onEditAmounts: () => void;
  onRemove: () => void;
}

const ADD: { label: string; hint: string; pick: 'paystub' | 'amounts' | ChangeKind }[] = [
  { label: 'Upload a paystub', hint: 'Works out every cheque from it', pick: 'paystub' },
  { label: 'A raise', hint: 'Same job, new pay', pick: 'raise' },
  { label: 'A new job', hint: 'New employer, or back to work', pick: 'job' },
  { label: 'Maternity or parental leave', hint: 'EI benefits, then back to the same job', pick: 'leave' },
  { label: 'The job ended', hint: 'Laid off, quit, or another leave', pick: 'ended' },
  { label: 'Monthly amount', hint: 'A past job, or pay without a paystub', pick: 'amounts' },
];

const monthLabel = (iso: string) => new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, 1).toLocaleDateString('en-CA', { month: 'short', year: 'numeric' });
const PAYMENT = { pay: 'Next paycheque', ei: 'Next EI payment', severance: 'Severance', topUp: 'Next top-up' } as const;

/**
 * A person's pay as one timeline, newest first: each job with its paystubs, raises, leaves and ending, and the
 * coming changes in take-home from CPP and EI; then the monthly amounts typed in before any paystub.
 * Everything is added from one menu, and each entry carries its own action.
 */
export function PayPanel({ inc, onClose, onUploadPaystub, onEditStub, onChange, onUndo, onEditAmounts, onRemove }: Props) {
  const today = todayIso();
  const month = today.slice(0, 7);
  const [adding, setAdding] = useState(false);
  const groups = timelineGroups(inc, today);
  const start = historyStartMonth(inc);
  const { next } = nextPay(inc, today);
  const total = start && month >= start ? incomeInMonth(inc, month) : inc.amount;

  const pick = (p: (typeof ADD)[number]['pick']) => {
    setAdding(false);
    if (p === 'paystub') onUploadPaystub?.();
    else if (p === 'amounts') onEditAmounts();
    else onChange(p);
  };

  return (
    <Modal open onClose={onClose} title={inc.person} panelClassName="pay-panel">
      <div className="pay-panel-head">
        <p className="pay-panel-total">
          <span className="money">{payMoney(total)}</span>
          <span className="pay-panel-muted"> in {monthLabel(today)}</span>
        </p>
        {next && (
          <p className="pay-panel-muted">
            {PAYMENT[next.kind]} {payDay(next.date)} · <span className="money">{payMoney(next.net)}</span>
          </p>
        )}
        <div className="pay-add">
          <button type="button" className="btn btn-xs pay-add-button" aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
            <Plus size={14} aria-hidden /> Add
          </button>
          {adding && (
            <div className="pay-add-menu" role="menu">
              {ADD.filter((a) => a.pick !== 'paystub' || onUploadPaystub).map((a) => (
                <button key={a.pick} type="button" role="menuitem" className="pay-add-item" onClick={() => pick(a.pick)}>
                  <span>{a.label}</span>
                  <small>{a.hint}</small>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="pay-timeline">
        {groups.map((g) => (
          <Group key={g.key} g={g} today={today} onUploadPaystub={onUploadPaystub} onEditStub={onEditStub} onChange={onChange} onUndo={onUndo} onEditAmounts={onEditAmounts} />
        ))}
      </div>

      <div className="pay-panel-foot">
        <DemoLock><button type="button" className="btn btn-xs btn-remove" onClick={onRemove}>Remove {inc.person}’s income</button></DemoLock>
      </div>
    </Modal>
  );
}

function Group({ g, today, onUploadPaystub, onEditStub, onChange, onUndo, onEditAmounts }: {
  g: TimelineGroup; today: string;
} & Pick<Props, 'onUploadPaystub' | 'onEditStub' | 'onChange' | 'onUndo' | 'onEditAmounts'>) {
  // The job they're in today; a job that hasn't started yet is a plan
  const current = g.kind === 'job' && g.from <= today && (g.to === null || g.to >= today);
  const planned = g.kind === 'job' && g.from > today;
  const range = g.kind === 'typed'
    ? (g.frequency || g.salary ? g.range : null)
    : g.from > today ? null : g.to === null ? `Since ${monthLabel(g.from)}` : `${monthLabel(g.from)} to ${monthLabel(g.to)}`;
  return (
    <section className={`pay-group${current ? ' is-current' : ''}`}>
      <header className="pay-group-head">
        <span className="pay-dot" aria-hidden />
        <span className="pay-group-title">{g.title}</span>
        {current && !g.status && <span className="status-badge confirmed-badge">Current</span>}
        {planned && <span className="status-badge reimbursed-badge">Starts {monthLabel(g.from)}</span>}
        {g.status && <span className={`status-badge ${g.status === 'Ended' ? 'category-badge' : 'unconfirmed-badge'}`}>{g.status}</span>}
      </header>
      {(range || g.frequency || g.role) && (
        <p className="pay-group-meta">
          {g.role && <span className="pay-group-role">{g.role}</span>}
          {g.role && (range || g.frequency) ? ' · ' : ''}
          {[range, g.frequency && FREQUENCY_LABELS[g.frequency]].filter(Boolean).join(' · ')}
          {g.salary ? <> · <span className="money">{payMoney(Math.round(g.salary)).replace(/\.00$/, '')}</span> a year</> : null}
        </p>
      )}
      <ol className="pay-entries">
        {g.entries.map((e) => (
          <Entry key={e.key} e={e} onUploadPaystub={onUploadPaystub} onEditStub={onEditStub} onChange={onChange} onUndo={(c, text) => onUndo(c, g.kind === 'job' ? `${g.title}: ${text}` : text)} onEditAmounts={onEditAmounts} />
        ))}
      </ol>
    </section>
  );
}

function Entry({ e, onUploadPaystub, onEditStub, onChange, onUndo, onEditAmounts }: { e: TimelineEntry } & Pick<Props, 'onUploadPaystub' | 'onEditStub' | 'onChange' | 'onUndo' | 'onEditAmounts'>) {
  const when = e.kind === 'typed' ? e.detail : payDay(e.date);
  const detail = e.kind === 'typed' ? undefined : e.detail;
  return (
    <li className={`pay-entry${e.kind === 'auto' || e.kind === 'return' || e.kind === 'start' ? ' is-auto' : ''}${e.planned ? ' is-planned' : ''}`}>
      <span className="pay-entry-when">{when}</span>
      <span className="pay-entry-body">
        <span className="pay-entry-title money">{e.title}</span>
        {detail && <span className="pay-entry-detail money">{detail}</span>}
      </span>
      <span className="pay-entry-actions">
        {e.kind === 'stub' && e.stub && <button type="button" className="pay-link" onClick={() => onEditStub(e.stub!)} title="Add the role, or when the job started">Edit</button>}
        {e.kind === 'stub' && onUploadPaystub && <button type="button" className="pay-link" onClick={onUploadPaystub} title="Upload it again, or a newer one">Replace</button>}
        {e.kind === 'typed' && <button type="button" className="pay-link" onClick={onEditAmounts}>Edit</button>}
        {e.change && (
          <>
            <button type="button" className="pay-link" onClick={() => onChange(e.change!.kind, e.change)}>Edit</button>
            <button type="button" className="pay-link" onClick={() => onUndo(e.change!, `${e.title}, ${payDay(e.date)}`)}>Undo</button>
          </>
        )}
        {e.kind === 'auto' && <span className="pay-entry-tag">Automatic</span>}
        {e.planned && e.kind !== 'auto' && <span className="pay-entry-tag">Planned</span>}
      </span>
    </li>
  );
}
