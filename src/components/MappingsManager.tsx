import { useEffect, useState } from 'react';
import type { SettingsProps } from './settings/shared';
import { CardsSettings } from './settings/CardsSettings';
import { PlanSettings } from './settings/PlanSettings';
import { RulesSettings } from './settings/RulesSettings';
import { HouseholdSettings } from './settings/HouseholdSettings';
import { CreditCard, House, Tags, Wallet } from 'lucide-react';

/** Settings is split into four groups; the open one is kept in the address (#settings/cards) so it can be linked to */
export type SettingsGroup = 'cards' | 'plan' | 'categories' | 'household';
const SETTINGS_GROUPS: { id: SettingsGroup; label: string; Icon: typeof CreditCard }[] = [
  { id: 'cards', label: 'Cards', Icon: CreditCard },
  { id: 'plan', label: 'Money plan', Icon: Wallet },
  { id: 'categories', label: 'Categories', Icon: Tags },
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
            {g.label}
          </button>
        ))}
      </nav>

      <div className="settings-panel">
        {group === 'cards' && <CardsSettings {...props} />}
        {group === 'plan' && <PlanSettings {...props} />}
        {group === 'categories' && <RulesSettings {...props} />}
        {group === 'household' && <HouseholdSettings {...props} />}
      </div>
    </div>
  );
}
