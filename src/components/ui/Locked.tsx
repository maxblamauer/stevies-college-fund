import { cloneElement, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { useDialogs } from './dialogContext';
import { DEMO_LOCK } from '../../lib/locks';

/**
 * Something you can see but not do here: turned off in the demo, or not something your role can change.
 * It keeps its place and label with a small lock, and a tap says why in a message at the bottom, so
 * nothing is refused after the fact. (Whole groups a role can't use are still hidden: Settings and roles.)
 */
export function LockedButton({ reason, className = 'btn btn-sm', children }: { reason: string; className?: string; children: ReactNode }) {
  const dialogs = useDialogs();
  return (
    <button
      type="button"
      className={`${className} is-locked`}
      aria-disabled="true"
      title={reason}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); dialogs.notify(reason); }}
    >
      <Lock size={12} strokeWidth={2.25} aria-hidden className="locked-icon" />
      {children}
      <span className="sr-only">. {reason}</span>
    </button>
  );
}

/** A setting shown as a value you can't change: the value with a small lock before it. A tap says why. */
export function LockedValue({ reason, children }: { reason: string; children: ReactNode }) {
  return <LockedButton reason={reason} className="locked-value">{children}</LockedButton>;
}

/**
 * A chart that doesn't say much yet: drawn greyed out behind a short note with a lock, and the step that
 * unlocks it when there is one (Add your pay).
 */
export function NeedsMore({ note, action, whole, children }: { note: string; action?: ReactNode; /** A whole view: the note stays in sight as it scrolls */ whole?: boolean; children: ReactNode }) {
  return (
    <div className={whole ? 'needs-more needs-more--whole' : 'needs-more'}>
      <div className="needs-more-behind" inert aria-hidden="true">{children}</div>
      <div className="needs-more-note">
        <span className="needs-more-text"><Lock size={14} strokeWidth={2.25} aria-hidden />{note}</span>
        {action}
      </div>
    </div>
  );
}

/**
 * The demo: a button that would save or remove, locked in place. Outside the demo it's the button as is.
 * The form it's in still opens, so it can be looked at; a primary goes plain, as a button you can't press
 * does (Buttons › Disabled). `reason` defaults to the demo's "can't save" message.
 */
export function DemoLock({ reason, children }: { reason?: string; children: ReactElement<{ className?: string; children?: ReactNode }> }) {
  const dialogs = useDialogs();
  if (!DEMO_LOCK) return children;
  const why = reason ?? DEMO_LOCK.saving;
  const { className = '', children: label } = children.props;
  return cloneElement(children as ReactElement<Record<string, unknown>>, {
    className: `${className.replace(/\bbtn-save\b/, '').replace(/\s+/g, ' ').trim()} is-locked`,
    disabled: false,
    'aria-disabled': 'true',
    title: why,
    onClick: (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); dialogs.notify(why); },
    children: <><Lock size={12} strokeWidth={2.25} aria-hidden className="locked-icon" />{label}<span className="sr-only">. {why}</span></>,
  });
}

/**
 * The demo: a switch or dropdown that saves as soon as it changes, kept as it is with a lock before it.
 * Pressing it says why instead of changing it. Outside the demo it's the control as is.
 */
export function DemoLockField({ reason, children }: { reason?: string; children: ReactNode }) {
  const dialogs = useDialogs();
  if (!DEMO_LOCK) return <>{children}</>;
  const why = reason ?? DEMO_LOCK.saving;
  const stop = (e: React.SyntheticEvent) => { e.preventDefault(); e.stopPropagation(); };
  return (
    <span
      className="locked-field"
      title={why}
      onClickCapture={(e) => { stop(e); dialogs.notify(why); }}
      onMouseDownCapture={stop}
      onPointerDownCapture={stop}
      onKeyDownCapture={(e) => { if (e.key !== 'Tab') { stop(e); if (e.key === 'Enter' || e.key === ' ') dialogs.notify(why); } }}
    >
      <Lock size={12} strokeWidth={2.25} aria-hidden className="locked-icon" />
      <span className="locked-field-control">{children}</span>
      <span className="sr-only">{why}</span>
    </span>
  );
}
