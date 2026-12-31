import type { ReactNode } from 'react';

/**
 * The header of a Settings section: the title and a line of context on the left, the section's one
 * action (Add …) on the right. Every section uses it, so they all line up the same way.
 */
export function SectionHead({ title, hint, action, id }: {
  title: string;
  hint?: ReactNode;
  /** The section's action, a `btn btn-sm section-head-action` button (or a group of them) */
  action?: ReactNode;
  id?: string;
}) {
  return (
    <div className="section-head">
      <div className="section-head-text">
        <h2 id={id} className="mappings-page-section-title">{title}</h2>
        {hint && <p className="hint">{hint}</p>}
      </div>
      {action}
    </div>
  );
}
