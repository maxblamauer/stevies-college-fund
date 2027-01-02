import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** A page with nothing in it yet: what goes here, and the one thing to do next */
export function EmptyState({ Icon, title, children, action }: {
  Icon: LucideIcon;
  title: string;
  children: ReactNode;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="empty-page">
      <span className="empty-page-icon" aria-hidden><Icon size={22} /></span>
      <h3 className="empty-page-title">{title}</h3>
      <p className="empty-page-text">{children}</p>
      {action && <button type="button" className="btn btn-save" onClick={action.onClick}>{action.label}</button>}
    </div>
  );
}
