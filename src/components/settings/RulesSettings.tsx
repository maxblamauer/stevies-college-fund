import { CategoriesSettings } from '../CategoriesSettings';
import { type SettingsProps } from './shared';

export function RulesSettings({ householdId, customCategories, onCustomCategoriesChange }: SettingsProps) {
  // Store rules still work in the background: changing a purchase's category updates its store's rule
  return <CategoriesSettings householdId={householdId} categories={customCategories} onChange={onCustomCategoriesChange} />;
}
