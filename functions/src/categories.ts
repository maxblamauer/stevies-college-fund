/**
 * The built-in spending categories Claude may choose from. Must match CATEGORIES in src/types/index.ts
 * (the app's tests check this), with 'Other' last.
 */
export const BUILT_IN_CATEGORIES = [
  'Groceries',
  'Restaurants & Dining',
  'Gas & Fuel',
  'Rides & Transit',
  'Shopping - Clothing',
  'Shopping - Online',
  'Shopping - General',
  'Shopping - Home',
  'Entertainment',
  'Subscriptions',
  'Alcohol & Liquor',
  'Health',
  'Utilities',
  'Travel',
  'Pets',
  'Auto & Maintenance',
  'Convenience Store',
  'Fees & Charges',
  'Payment',
  'Cashback',
  'Other',
] as const;
