import type { ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { useDialogs } from './dialogContext';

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
