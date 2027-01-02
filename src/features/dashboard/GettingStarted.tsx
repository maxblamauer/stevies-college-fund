import { Check, CreditCard, FileText, Wallet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { CLAUDE_OFF } from '../../lib/claudeAccess';

interface Step {
  Icon: LucideIcon;
  title: string;
  hint: string;
  action: string;
  done: boolean;
  optional?: boolean;
  onClick?: () => void;
}

/**
 * The dashboard before there's anything to show: the steps to get there, each ticked off once done,
 * so a new household knows what comes next instead of facing an empty page.
 */
export function GettingStarted({ hasCard, hasPay, claude, onSetUpCard, onUpload, onAddPay }: {
  hasCard: boolean;
  /** Card setup reads a statement with Claude: without it, step one says so instead of offering a button */
  claude: boolean;
  hasPay: boolean;
  onSetUpCard?: () => void;
  onUpload?: () => void;
  onAddPay?: () => void;
}) {
  const steps: Step[] = [
    {
      Icon: CreditCard,
      title: 'Set up a card',
      hint: claude ? 'Name it and upload one statement, so the app learns its layout.' : CLAUDE_OFF,
      action: 'Set up',
      done: hasCard,
      onClick: claude ? onSetUpCard : undefined,
    },
    {
      Icon: FileText,
      title: 'Upload a statement',
      // Uploading needs a card to file the statement under, so this waits for step one
      hint: hasCard ? 'Each statement fills in its purchases and their categories.' : 'Once a card is set up.',
      action: 'Upload',
      done: false,
      onClick: hasCard ? onUpload : undefined,
    },
    {
      Icon: Wallet,
      title: 'Add your pay',
      hint: 'Take-home pay, to see what’s left each month.',
      action: 'Add',
      done: hasPay,
      optional: true,
      onClick: onAddPay,
    },
  ];
  return (
    <section className="getting-started" aria-labelledby="getting-started-title">
      <h2 id="getting-started-title" className="getting-started-title">Get started</h2>
      <p className="getting-started-lead">Your dashboard fills in once there’s a statement.</p>
      <ol className="getting-started-steps">
        {steps.map((s) => (
          <li key={s.title} className={`getting-started-step${s.done ? ' getting-started-step--done' : ''}`}>
            <span className="getting-started-icon" aria-hidden>
              {s.done ? <Check size={16} strokeWidth={2.5} /> : <s.Icon size={16} />}
            </span>
            <span className="getting-started-text">
              <strong>
                {s.title}
                {s.optional && <span className="getting-started-optional"> · optional</span>}
              </strong>
              <span>{s.done ? 'Done' : s.hint}</span>
            </span>
            {!s.done && s.onClick && (
              <button type="button" className="btn btn-sm" onClick={s.onClick}>{s.action}</button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
