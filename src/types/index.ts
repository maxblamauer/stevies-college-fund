export interface Transaction {
  id: number;
  statement_id: number;
  trans_date: string;
  posting_date: string;
  description: string;
  amount: number;
  is_credit: boolean;
  cardholder: string;
  category: string;
  confirmed: boolean;
  source?: 'pdf' | 'manual' | 'screenshot';  // how the transaction was added
}

export interface Statement {
  id: number;
  filename: string;
  statement_date: string;
  period_start: string;
  period_end: string;
  total_balance: number;
  uploaded_at: string;
  status?: 'in-progress' | 'finalized';  // default 'finalized' for backwards compat
}

export interface CategoryMapping {
  merchant_pattern: string;
  category: string;
}

export interface MonthlyTotal {
  month: string;
  total: number;
  category?: string;
}

export interface CardProfile {
  id?: string;
  cardLabel: string;            // user-friendly name, e.g. "BMO Mastercard"
  bankName: string;             // detected bank name
  cardholders: string[];        // display names, e.g. ["Alex Morgan", "Sam Lee"]
  cardholderPatterns: string[]; // patterns to match in PDF, e.g. ["MR ALEX MORGAN", "MS SAM LEE"]
  hasSections: boolean;         // true if statement splits transactions by cardholder
  useTwoDateFormat: boolean;    // true if transactions have trans date + posting date
  creditIndicator: string;      // "CR", "-", etc.
  /** Last four digits in BMO purchase alerts → whose card it is (Settings › Automatic purchases) */
  alertEndings?: Record<string, string>;
  /** Exact labels the statement prints before its purchases and credits totals, learned by Claude */
  totalsLabels?: { purchases?: string; credits?: string };
}

export interface FixedExpense {
  id?: string;
  label: string;
  amount: number;
  category: string;
  frequency: 'monthly';
  startDate: string;   // YYYY-MM-DD
  endDate?: string;     // YYYY-MM-DD, optional — ongoing if not set
  /** What it cost before, each up to and including a month ('YYYY-MM'), oldest first. Like IncomeSource.earlier. */
  earlier?: { until: string; amount: number }[];
}

export interface IncomeSource {
  id?: string;
  person: string;
  amount: number;        // monthly amount now
  /** What this person earned before, each up to and including a month ('YYYY-MM'), oldest first. */
  earlier?: { until: string; amount: number }[];
}

export interface BudgetGoal {
  id?: string;
  category: string;
  monthlyAmount: number;
}

export const CATEGORIES = [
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

export type Category = (typeof CATEGORIES)[number];

/**
 * What a click on the dashboard opens in Transactions. Clicking a thing (category, merchant, purchase,
 * budget, recurring charge) always opens Transactions filtered to it; clicking a month or day stays put.
 */
export interface TxnFocus {
  category?: string;
  /** A merchant as the dashboard names it, with the raw statement lines that make it up */
  merchant?: { name: string; descriptions: string[] };
  /** One day, YYYY-MM-DD */
  date?: string;
  /** The statement the chart was showing, when it differs from the dashboard's picker */
  statement?: string;
  /** Only purchases still to confirm (the dashboard's "to review") */
  unconfirmed?: boolean;
}

/** A category the household added (Settings › Categories). */
export interface CustomCategory {
  name: string;
  /** The chart group it shows under, or null to be its own group */
  parent: string | null;
}
