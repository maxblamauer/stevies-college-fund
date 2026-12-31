import { useEffect, useState } from 'react';
import type { SettingsProps } from './shared';
import { CardsSettings } from './CardsSettings';
import { BillsSettings } from './BillsSettings';
import { IncomeSettings } from './IncomeSettings';
import { CategoriesSettings } from './CategoriesSettings';
import { HouseholdSettings } from './HouseholdSettings';
import { ChevronRight, CreditCard, House, Mail, Receipt, Tags, Wallet } from 'lucide-react';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { EmailSettings } from './EmailSettings';

/**
 * Settings is split into six groups; the open one is kept in the address (#settings/household) so it can
 * be linked to. Bills & budget keeps the id 'plan' from when it also held income (Money plan).
 */
export type SettingsGroup = 'household' | 'cards' | 'income' | 'plan' | 'categories' | 'emails';
const SETTINGS_GROUPS: { id: SettingsGroup; label: string; short?: string; hint: string; Icon: typeof CreditCard }[] = [
  { id: 'household', label: 'Household', hint: 'Appearance, preferences, year-end, account', Icon: House },
  { id: 'cards', label: 'Cards', hint: 'Your cards and purchase alerts', Icon: CreditCard },
  { id: 'income', label: 'Income', hint: 'Take-home pay and paystubs', Icon: Wallet },
  { id: 'plan', label: 'Bills & budget', short: 'Bills', hint: 'Fixed expenses and monthly limits', Icon: Receipt },
  { id: 'categories', label: 'Categories', hint: 'Categories of your own', Icon: Tags },
  { id: 'emails', label: 'Emails', hint: 'Summaries and heads-ups', Icon: Mail },
];
/** The group in the address, if there is one */
function groupFromHash(): SettingsGroup | null {
  const id = window.location.hash.replace(/^#settings\/?/, '');
  return SETTINGS_GROUPS.some((g) => g.id === id) ? (id as SettingsGroup) : null;
}

interface Props extends SettingsProps {
  /** Phones: the Back button above the groups, to the page Settings was opened from */
  backLabel?: string;
  onBack?: () => void;
}

/**
 * Settings: six groups, each in its own file in this folder. Wide screens show the groups as a nav beside
 * the open one. Phones start on a list of the groups, like a phone's own settings, and open one at a time.
 */
export function SettingsPage(props: Props) {
  const phone = useMediaQuery('(max-width: 640px)');
  const [picked, setPicked] = useState<SettingsGroup | null>(groupFromHash);
  // Wide screens always have a group open; phones may be on the list (null)
  const group = picked ?? (phone ? null : SETTINGS_GROUPS[0].id);
  const openGroup = (g: SettingsGroup | null) => {
    setPicked(g);
    window.scrollTo({ top: 0 });
  };
  // Keep the address in step while Settings is open; leaving Settings clears it
  useEffect(() => {
    window.history.replaceState(null, '', group ? `#settings/${group}` : '#settings');
    return () => window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, [group]);
  const back = phone && group
    ? { label: 'Settings', onClick: () => openGroup(null) }
    : props.onBack ? { label: props.backLabel ?? 'Dashboard', onClick: props.onBack } : null;

  return (
    <div className="settings-page">
      {back && (
        <button type="button" className="txn-back settings-back" onClick={back.onClick} aria-label={`Back to ${back.label}`}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 3L5 8l5 5" /></svg>
          {back.label}
        </button>
      )}
      {phone && !group && (
        <nav className="settings-index" aria-label="Settings">
          <h1 className="settings-index-title">Settings</h1>
          <ul>
            {SETTINGS_GROUPS.map((g) => (
              <li key={g.id}>
                <button type="button" className="settings-index-item" onClick={() => openGroup(g.id)}>
                  <g.Icon size={18} aria-hidden="true" />
                  <span className="settings-index-text">
                    <strong>{g.label}</strong>
                    <span>{g.hint}</span>
                  </span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {!phone && (
      <nav className="settings-nav" aria-label="Settings">
        {SETTINGS_GROUPS.map((g) => (
          <button
            key={g.id}
            type="button"
            className={`settings-nav-item${group === g.id ? ' is-active' : ''}`}
            aria-current={group === g.id ? 'page' : undefined}
            onClick={() => openGroup(g.id)}
          >
            <g.Icon size={16} aria-hidden="true" />
            <span className="settings-nav-long">{g.label}</span>
            <span className="settings-nav-short">{g.short ?? g.label}</span>
          </button>
        ))}
      </nav>
      )}

      {group && (
      <div className="settings-panel">
        {group === 'cards' && <CardsSettings {...props} />}
        {group === 'income' && <IncomeSettings {...props} />}
        {group === 'plan' && <BillsSettings {...props} />}
        {/* Store rules still work in the background: changing a purchase's category updates its store's rule */}
        {group === 'categories' && <CategoriesSettings householdId={props.householdId} categories={props.customCategories} onChange={props.onCustomCategoriesChange} />}
        {group === 'emails' && <EmailSettings householdId={props.householdId} onOpenCards={() => openGroup('cards')} />}
        {group === 'household' && <HouseholdSettings {...props} />}
      </div>
      )}
    </div>
  );
}
