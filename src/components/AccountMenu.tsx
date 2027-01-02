import { useState } from 'react';
import { Eye, EyeOff, LogOut, Moon, Settings, Sun } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { usePopupMenu } from '../hooks/usePopupMenu';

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
  /** Something in Settings still to do (income not added yet): a small dot on the photo and on Settings */
  nudge?: string;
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

/** The header's control on the right: your photo (or initials), opening Dark mode, Hide amounts, Settings and Sign out */
export function AccountMenu({ name, email, blurAmounts, onBlurAmounts, inSettings, onSettings, onSignOut, photoURL, nudge }: Props) {
  const { open, setOpen, wrapRef, buttonRef, menuRef, onMenuKey, pick } = usePopupMenu();
  const { theme, toggleTheme } = useTheme();
  const dark = theme === 'dark';

  return (
    <div className="account-menu" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`account-menu-button${inSettings ? ' is-on' : ''}${blurAmounts ? ' is-blurred' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account: ${name}${blurAmounts ? ', amounts hidden' : ''}${nudge ? `, ${nudge}` : ''}`}
        onClick={() => setOpen((v) => !v)}
      >
        <Avatar name={name} photoURL={photoURL} />
        {/* Amounts hidden: a closed eye on the button, so it's clear why numbers are blurred */}
        {blurAmounts && <span className="account-menu-hidden" aria-hidden><EyeOff size={10} strokeWidth={2.5} /></span>}
        {nudge && <span className="nudge-dot nudge-dot--avatar" aria-hidden />}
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
          <button type="button" role="menuitem" aria-current={inSettings ? 'page' : undefined}
            className={`account-menu-item${inSettings ? ' is-current' : ''}`} onClick={pick(onSettings)}>
            <Settings size={16} aria-hidden />
            <span>Settings</span>
            {nudge && <span className="account-menu-nudge">{nudge}<span className="nudge-dot" aria-hidden /></span>}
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
