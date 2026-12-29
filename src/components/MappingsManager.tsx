import { useEffect, useState } from 'react';
import type { SettingsProps } from './settings/shared';
import { CardsSettings } from './settings/CardsSettings';
import { PlanSettings } from './settings/PlanSettings';
import { RulesSettings } from './settings/RulesSettings';
import { HouseholdSettings } from './settings/HouseholdSettings';
import { CreditCard, House, Mail, Tags, Wallet } from 'lucide-react';
import { EmailSettings } from './settings/EmailSettings';

/** Settings is split into four groups; the open one is kept in the address (#settings/cards) so it can be linked to */
export type SettingsGroup = 'cards' | 'plan' | 'categories' | 'emails' | 'household';
const SETTINGS_GROUPS: { id: SettingsGroup; label: string; short?: string; Icon: typeof CreditCard }[] = [
  { id: 'cards', label: 'Cards', Icon: CreditCard },
  { id: 'plan', label: 'Money plan', short: 'Plan', Icon: Wallet },
  { id: 'categories', label: 'Categories', Icon: Tags },
  { id: 'emails', label: 'Emails', Icon: Mail },
  { id: 'household', label: 'Household', Icon: House },
];
function groupFromHash(): SettingsGroup {
  const id = window.location.hash.replace(/^#settings\/?/, '');
  return SETTINGS_GROUPS.some((g) => g.id === id) ? (id as SettingsGroup) : 'cards';
}

interface Props extends SettingsProps {
  /** Unused: mode now lives in Settings › Theme (ThemeSettings reads it from ThemeContext). */
  theme?: 'light' | 'dark';
  onThemeChange?: (theme: 'light' | 'dark') => void;
}

/** Settings: a nav of four groups, each in its own file under ./settings */
export function MappingsManager(props: Props) {
  const [group, setGroup] = useState<SettingsGroup>(groupFromHash);
  const openGroup = (g: SettingsGroup) => {
    setGroup(g);
    window.history.replaceState(null, '', `#settings/${g}`);
    window.scrollTo({ top: 0 });
  };
  // Keep the address in step while Settings is open; leaving Settings clears it
  useEffect(() => {
    window.history.replaceState(null, '', `#settings/${groupFromHash()}`);
    return () => window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, []);

  return (
    <div className="mappings-page settings-page">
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
        {group === 'plan' && <PlanSettings {...props} />}
        {group === 'categories' && <RulesSettings {...props} />}
        {group === 'emails' && <EmailSettings householdId={props.householdId} onOpenCards={() => openGroup('cards')} />}
        {group === 'household' && <HouseholdSettings {...props} />}
      </div>
    </div>
  );
}
