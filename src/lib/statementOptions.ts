import { monthFullLabel, spendingMonth, statementRangeLabel, type MonthBasis, type StatementDates } from './spendingMonth';

export interface PickerStatement extends StatementDates {
  id: string;
  status?: string;
  cardProfileId?: string;
}

export interface StatementOption { value: string; label: string; group: string }

/**
 * The statement picker, grouped under the month each statement counts toward ("December 2026"), so a
 * year of two cards reads as twelve months rather than 24 lines. Inside a month each statement is its
 * days, with the card's name when more than one card is shown.
 */
export function statementOptions(
  statements: PickerStatement[],
  basis: MonthBasis,
  cardLabelOf?: (cardProfileId: string | undefined) => string | undefined,
): StatementOption[] {
  return statements.map((s) => {
    const card = cardLabelOf?.(s.cardProfileId);
    const range = statementRangeLabel(s);
    return {
      value: s.id,
      group: monthFullLabel(spendingMonth(s, basis)),
      label: [card, range].filter(Boolean).join(' · ') || 'Statement',
    };
  });
}
