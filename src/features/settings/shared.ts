import type { MonthBasis } from '../../lib/spendingMonth';
import type { CustomCategory } from '../../types';
import type { Role } from '../../lib/roles';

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
  /** You, who owns the household, and your role in it (lib/roles.ts: what each can do) */
  userId: string;
  userEmail: string;
  ownerId: string;
  role: Role;
  onOwnerChange: (ownerId: string) => void;
  onLeaveHousehold: () => Promise<void>;
  onDeleteHousehold: () => Promise<void>;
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
