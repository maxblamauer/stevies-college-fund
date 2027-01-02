import { BackButton } from '../../components/ui/BackButton';
import { useEffect, useState } from 'react';
import type { SettingsProps } from './shared';
import { CardsSettings } from './CardsSettings';
import { BillsSettings } from './BillsSettings';
import { IncomeSettings } from './IncomeSettings';
import { CategoriesSettings } from './CategoriesSettings';
import { HouseholdSettings } from './HouseholdSettings';
import { PeopleAccountSettings } from './PeopleAccountSettings';
import { ChevronRight, CreditCard, House, Mail, Receipt, Tags, Users, Wallet } from 'lucide-react';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { EmailSettings } from './EmailSettings';
import { canSetUp } from '../../lib/roles';
import { useClaudeAccess } from '../../lib/claudeAccess';

/**
 * Settings is split into seven groups; the open one is kept in the address (#settings/household) so it can
 * be linked to. Bills & budget keeps the id 'plan' from when it also held income (Money plan).
 */
export type SettingsGroup = 'household' | 'people' | 'cards' | 'income' | 'plan' | 'categories' | 'emails';
/** The groups that change the household's settings, which a user (lib/roles.ts) doesn't see */
const SETUP_GROUPS: SettingsGroup[] = ['cards', 'income', 'plan', 'categories'];
const SETTINGS_GROUPS: { id: SettingsGroup; label: string; short?: string; hint: string; Icon: typeof CreditCard }[] = [
  { id: 'household', label: 'Household', hint: 'Appearance, preferences, year-end', Icon: House },
  { id: 'people', label: 'People & account', short: 'People', hint: 'Who’s in the household, and your sign-in', Icon: Users },
  { id: 'cards', label: 'Cards', hint: 'Your cards and purchase alerts', Icon: CreditCard },
  { id: 'income', label: 'Income', hint: 'Take-home pay and paystubs', Icon: Wallet },
  { id: 'plan', label: 'Bills & budget', short: 'Bills', hint: 'Fixed expenses and monthly limits', Icon: Receipt },
  { id: 'categories', label: 'Categories', hint: 'Categories of your own', Icon: Tags },
  { id: 'emails', label: 'Emails', hint: 'Summaries and heads-ups', Icon: Mail },
];
/** The group in the address, if there is one */
function groupFromHash(groups: typeof SETTINGS_GROUPS): SettingsGroup | null {
  const id = window.location.hash.replace(/^#settings\/?/, '');
  return groups.some((g) => g.id === id) ? (id as SettingsGroup) : null;
}

interface Props extends SettingsProps {
  /** Phones: the Back button above the groups, to the dashboard */
  onBack?: () => void;
  /** A card is set up but there's no income yet: a dot on Income */
  needsIncome?: boolean;
}

/**
 * Settings: seven groups, each in its own file in this folder. Wide screens show the groups as a nav beside
 * the open one. Phones start on a list of the groups, like a phone's own settings, and open one at a time.
 */
export function SettingsPage(props: Props) {
  const phone = useMediaQuery('(max-width: 640px)');
  // Emails are sent by the server only for households that may use it (the same list as Claude), so
  // they're left out when this household can't
  const claude = useClaudeAccess(props.householdId);
  const groups = (canSetUp(props.role) ? SETTINGS_GROUPS : SETTINGS_GROUPS.filter((g) => !SETUP_GROUPS.includes(g.id)))
    .filter((g) => claude || g.id !== 'emails');
  const [picked, setPicked] = useState<SettingsGroup | null>(() => groupFromHash(groups));
  // Wide screens always have a group open; phones may be on the list (null)
  const group = picked && groups.some((g) => g.id === picked) ? picked : (phone ? null : groups[0].id);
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
    : props.onBack ? { label: 'Dashboard', onClick: props.onBack } : null;

  return (
    <div className="settings-page">
      {back && <BackButton label={back.label} onClick={back.onClick} className="settings-back" />}
      {phone && !group && (
        <nav className="settings-index" aria-label="Settings">
          <h1 className="settings-index-title">Settings</h1>
          <ul>
            {groups.map((g) => (
              <li key={g.id}>
                <button type="button" className="settings-index-item" onClick={() => openGroup(g.id)}>
                  <g.Icon size={18} aria-hidden="true" />
                  <span className="settings-index-text">
                    <strong>{g.label}{g.id === 'income' && props.needsIncome && <span className="nudge-dot nudge-dot--inline" aria-label=", not added yet" />}</strong>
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
        {groups.map((g) => (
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
            {g.id === 'income' && props.needsIncome && <span className="nudge-dot nudge-dot--inline" aria-label=", not added yet" />}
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
        {group === 'emails' && <EmailSettings householdId={props.householdId} canSetUp={canSetUp(props.role)} onOpenCards={() => openGroup('cards')} />}
        {group === 'household' && <HouseholdSettings {...props} />}
        {group === 'people' && <PeopleAccountSettings {...props} />}
      </div>
      )}
    </div>
  );
}
