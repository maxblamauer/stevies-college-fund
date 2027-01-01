import { ChevronDown } from 'lucide-react';
import { usePopupMenu } from '../hooks/usePopupMenu';

interface Page {
  id: string;
  label: string;
  Icon: React.ComponentType<{ size?: number; 'aria-hidden'?: boolean }>;
  /** Things waiting there (purchases to review), shown beside it */
  badge?: number;
  onSelect: () => void;
}

interface Props {
  /** The page you're on, as the button's label (it may be one that isn't in the list, like Settings) */
  currentId: string;
  currentLabel: string;
  pages: Page[];
}

/**
 * Phones: the page you're on, as a button in the header ("Transactions ▾") that lists the app's pages.
 * It says where you are and how to move in one place. Wide screens have tabs instead.
 */
export function PageMenu({ currentId, currentLabel, pages }: Props) {
  const { open, setOpen, wrapRef, buttonRef, menuRef, onMenuKey, pick } = usePopupMenu();
  const waiting = pages.reduce((n, p) => n + (p.badge ?? 0), 0);

  return (
    <div className="page-menu" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="page-menu-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${currentLabel}: go to another page${waiting ? `, ${waiting} to review` : ''}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="page-menu-label">{currentLabel}</span>
        {waiting > 0 && <span className="tab-badge" aria-hidden>{waiting}</span>}
        <ChevronDown size={16} aria-hidden />
      </button>
      {open && (
        <div className="account-menu-panel page-menu-panel" role="menu" aria-label="Pages" ref={menuRef} onKeyDown={onMenuKey}>
          {pages.map(({ id, label, Icon, badge, onSelect }) => {
            const current = id === currentId;
            return (
              <button key={id} type="button" role="menuitem" aria-current={current ? 'page' : undefined}
                className={`account-menu-item${current ? ' is-current' : ''}`} onClick={pick(onSelect)}>
                <Icon size={16} aria-hidden />
                <span>{label}</span>
                {badge ? <span className="tab-badge" aria-label={`${badge} to review`}>{badge}</span> : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
