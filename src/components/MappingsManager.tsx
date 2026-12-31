import { useEffect, useState } from 'react';
import type { SettingsProps } from './settings/shared';
import { CardsSettings } from './settings/CardsSettings';
import { BillsSettings } from './settings/BillsSettings';
import { IncomeSettings } from './settings/IncomeSettings';
import { RulesSettings } from './settings/RulesSettings';
import { HouseholdSettings } from './settings/HouseholdSettings';
import { CreditCard, House, Mail, Receipt, Tags, Wallet } from 'lucide-react';
import { EmailSettings } from './settings/EmailSettings';

/**
 * Settings is split into six groups; the open one is kept in the address (#settings/household) so it can
 * be linked to. Bills & budget keeps the id 'plan' from when it also held income (Money plan).
 */
export type SettingsGroup = 'household' | 'cards' | 'income' | 'plan' | 'categories' | 'emails';
const SETTINGS_GROUPS: { id: SettingsGroup; label: string; short?: string; Icon: typeof CreditCard }[] = [
  { id: 'household', label: 'Household', Icon: House },
  { id: 'cards', label: 'Cards', Icon: CreditCard },
  { id: 'income', label: 'Income', Icon: Wallet },
  { id: 'plan', label: 'Bills & budget', short: 'Bills', Icon: Receipt },
  { id: 'categories', label: 'Categories', Icon: Tags },
  { id: 'emails', label: 'Emails', Icon: Mail },
];
/** The group in the address, or the first one */
function groupFromHash(): SettingsGroup {
  const id = window.location.hash.replace(/^#settings\/?/, '');
  return SETTINGS_GROUPS.some((g) => g.id === id) ? (id as SettingsGroup) : SETTINGS_GROUPS[0].id;
}

interface Props extends SettingsProps {
  /** Unused: mode now lives in Settings › Theme (ThemeSettings reads it from ThemeContext). */
  theme?: 'light' | 'dark';
  onThemeChange?: (theme: 'light' | 'dark') => void;
  /** Phones: the Back button above the groups, to the page Settings was opened from */
  backLabel?: string;
  onBack?: () => void;
}

/** Settings: a nav of six groups, each in its own file under ./settings */
export function MappingsManager(props: Props) {
  const [group, setGroup] = useState<SettingsGroup>(groupFromHash);
  const openGroup = (g: SettingsGroup) => {
    setGroup(g);
    window.history.replaceState(null, '', `#settings/${g}`);
    window.scrollTo({ top: 0 });
  };
  // Keep the address in step while Settings is open; leaving Settings clears it
  useEffect(() => {
    window.history.replaceState(null, '', `#settings/${group}`);
    return () => window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, [group]);

  return (
    <div className="mappings-page settings-page">
      {props.onBack && (
        <button type="button" className="txn-back settings-back" onClick={props.onBack} aria-label={`Back to ${props.backLabel ?? 'Dashboard'}`}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 3L5 8l5 5" /></svg>
          {props.backLabel ?? 'Dashboard'}
        </button>
      )}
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

      <div className="settings-panel">
        {group === 'cards' && <CardsSettings {...props} />}
        {group === 'income' && <IncomeSettings {...props} />}
        {group === 'plan' && <BillsSettings {...props} />}
        {group === 'categories' && <RulesSettings {...props} />}
        {group === 'emails' && <EmailSettings householdId={props.householdId} onOpenCards={() => openGroup('cards')} />}
        {group === 'household' && <HouseholdSettings {...props} />}
      </div>
    </div>
  );
}
