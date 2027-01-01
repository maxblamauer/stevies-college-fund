import type { MonthBasis } from '../../lib/spendingMonth';
import type { CustomCategory } from '../../types';

/** What every Settings group is given by App */
export interface SettingsProps {
  householdId: string;
  excludeReimbursed: boolean;
  onExcludeReimbursedChange: (value: boolean) => void;
  availableYears: string[];
  closedYears: string[];
  onYearClosedChange: (year: string, closed: boolean) => Promise<void>;
  monthBasis: MonthBasis;
  onMonthBasisChange: (basis: MonthBasis) => Promise<void>;
  householdName: string;
  /** You, and who owns the household (invites, removing people and deleting it are the owner's) */
  userId: string;
  userEmail: string;
  ownerId: string;
  onOwnerChange: (ownerId: string) => void;
  onLeaveHousehold: () => Promise<void>;
  customCategories: CustomCategory[];
  onCustomCategoriesChange: (next: CustomCategory[]) => void;
  onLogout: () => void;
  onDeleteAccount: () => void;
  userName: string;
}

/** What went wrong with a test summary, in words: the server's own message, or a plain one for its codes. */
export function summaryErrorText(err: unknown): string {
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
  const message = err instanceof Error ? err.message : '';
  switch (code) {
    case 'functions/failed-precondition':
    case 'functions/permission-denied':
    case 'functions/unavailable':
      // These come with a message written for people (see functions/src/index.ts)
      return message || 'That didn’t work. Try again later.';
    case 'functions/unauthenticated':
      return 'Sign out and back in, then try again.';
    case 'functions/deadline-exceeded':
      return 'That took too long. Try again in a minute.';
    default:
      return 'Something went wrong sending it. Try again in a minute.';
  }
}
