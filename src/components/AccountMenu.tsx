import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, LogOut, Moon, Settings, Sun } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';

interface Props {
  name: string;
  email?: string | null;
  blurAmounts: boolean;
  onBlurAmounts: (on: boolean) => void;
  inSettings: boolean;
  onSettings: () => void;
  onSignOut: () => void;
  /** Google profile photo, when the account has one */
  photoURL?: string | null;
  /** Phones: the app's pages, listed above Settings (wide screens have them as tabs in the header) */
  sections?: { id: string; label: string; Icon: React.ComponentType<{ size?: number; 'aria-hidden'?: boolean }>; current: boolean; badge?: number; onSelect: () => void }[];
  /** Phones: purchases to review, as a count on the button (wide screens show it on the Transactions tab) */
  reviewCount?: number;
}

/** "Alex Morgan" → "AM"; "Cher" → "C" */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/** You, as a circle: your Google photo, or your initials when there isn't one (or it doesn't load) */
function Avatar({ name, photoURL, size = 'md' }: { name: string; photoURL?: string | null; size?: 'md' | 'lg' }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className={`avatar avatar--${size}`} aria-hidden>
      {photoURL && !broken
        ? <img src={photoURL} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        : initials(name)}
    </span>
  );
}

/**
 * The header's one control on the right: your photo (or initials), opening Dark mode, Hide amounts, Settings and Sign out.
 * On phones it also holds the app's pages, since there are no tabs there.
 */
export function AccountMenu({ name, email, blurAmounts, onBlurAmounts, inSettings, onSettings, onSignOut, photoURL, sections = [], reviewCount = 0 }: Props) {
  const [open, setOpen] = useState(false);
  const { theme, toggleTheme } = useTheme();
  const dark = theme === 'dark';
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    // First item gets focus, so the keyboard can go straight down the list
    [...(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])].find((el) => el.offsetParent)?.focus();
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); buttonRef.current?.focus(); }
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const onMenuKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])].filter((el) => el.offsetParent);
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };

  const pick = (fn: () => void) => () => { setOpen(false); fn(); };

  return (
    <div className="account-menu" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`account-menu-button${inSettings ? ' is-on' : ''}${blurAmounts ? ' is-blurred' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account: ${name}${blurAmounts ? ', amounts hidden' : ''}${reviewCount ? `, ${reviewCount} to review` : ''}`}
        onClick={() => setOpen((v) => !v)}
      >
        <Avatar name={name} photoURL={photoURL} />
        {/* Amounts hidden: a closed eye on the button, so it's clear why numbers are blurred */}
        {blurAmounts && <span className="account-menu-hidden" aria-hidden><EyeOff size={10} strokeWidth={2.5} /></span>}
        {reviewCount > 0 && <span className="account-menu-count tab-badge" aria-hidden>{reviewCount}</span>}
      </button>
      {open && (
        <div className="account-menu-panel" role="menu" aria-label="Account" ref={menuRef} onKeyDown={onMenuKey}>
          <div className="account-menu-who">
            <Avatar name={name} photoURL={photoURL} size="lg" />
            <span className="account-menu-who-text">
              <strong>{name}</strong>
              {email && <span>{email}</span>}
            </span>
          </div>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={dark}
            className="account-menu-item"
            onClick={toggleTheme}
          >
            {/* The icon shows the mode you're in: a moon in dark, a sun in light */}
            {dark ? <Moon size={16} aria-hidden /> : <Sun size={16} aria-hidden />}
            <span>Dark mode</span>
            <span className={`account-menu-switch${dark ? ' is-on' : ''}`} aria-hidden />
          </button>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={blurAmounts}
            className="account-menu-item"
            onClick={() => onBlurAmounts(!blurAmounts)}
          >
            {/* Like the mode icon, it shows the state you're in: a closed eye while amounts are hidden */}
            {blurAmounts ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
            <span>Hide amounts</span>
            <span className={`account-menu-switch${blurAmounts ? ' is-on' : ''}`} aria-hidden />
          </button>
          {sections.length > 0 && (
            <div className="account-menu-sections">
              <div className="account-menu-sep" role="separator" />
              {sections.map(({ id, label, Icon, current, badge, onSelect }) => (
                <button key={id} type="button" role="menuitem" aria-current={current ? 'page' : undefined}
                  className={`account-menu-item${current ? ' is-current' : ''}`} onClick={pick(onSelect)}>
                  <Icon size={16} aria-hidden />
                  <span>{label}</span>
                  {badge ? <span className="tab-badge" aria-label={`${badge} to review`}>{badge}</span> : null}
                </button>
              ))}
            </div>
          )}
          <button type="button" role="menuitem" aria-current={inSettings ? 'page' : undefined}
            className={`account-menu-item${inSettings ? ' is-current' : ''}`} onClick={pick(onSettings)}>
            <Settings size={16} aria-hidden />
            <span>Settings</span>
          </button>
          <div className="account-menu-sep" role="separator" />
          <button type="button" role="menuitem" className="account-menu-item" onClick={pick(onSignOut)}>
            <LogOut size={16} aria-hidden />
            <span>Sign out</span>
          </button>
        </div>
      )}
    </div>
  );
}
