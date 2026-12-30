import { FilterSelect } from './FilterSelect';

interface Option { value: string; label: string; group?: string }

interface Props {
  /** Years with statements, newest first. The year picker hides when there's only one. */
  years: string[];
  /** '' = all years */
  year: string;
  onYear: (year: string) => void;
  closedYears: string[];
  statements: Option[];
  statement: string;
  onStatement: (id: string) => void;
  cards: Option[];
  card: string;
  onCard: (id: string) => void;
  people: Option[];
  person: string;
  onPerson: (name: string) => void;
  /** Reimbursed purchases left out of totals (Settings › Household): shown here so totals never surprise */
  excludeReimbursed?: boolean;
  onIncludeReimbursed?: () => void;
}

/**
 * What the Dashboard and Transactions are looking at: year, statement, card and person, in the same
 * order on both. A choice made on one screen is still there on the other. Pickers with nothing to
 * choose between (one card, one person) are left out.
 * Phones show year, statement and card in one row; the person picker only once someone is picked
 * (picked on a wider screen), so it can be cleared.
 */
export function ScopeBar({
  years, year, onYear, closedYears,
  statements, statement, onStatement,
  cards, card, onCard, people, person, onPerson,
  excludeReimbursed, onIncludeReimbursed,
}: Props) {
  return (
    <div className="scope-bar" role="group" aria-label="What to show">
      {years.length > 1 && (
        <FilterSelect
          className="filter-pill scope-year"
          ariaLabel="Year"
          value={year}
          onChange={onYear}
          options={[
            ...years.map((y) => ({ value: y, label: closedYears.includes(y) ? `${y} (closed)` : y })),
            { value: '', label: 'All years' },
          ]}
        />
      )}
      <FilterSelect
        className="filter-pill scope-statement"
        ariaLabel="Statement"
        value={statement}
        onChange={onStatement}
        options={[{ value: '', label: 'All months' }, ...statements]}
      />
      {cards.length > 1 && (
        <FilterSelect
          className={`filter-pill scope-card${card ? ' is-set' : ''}`}
          ariaLabel="Card"
          value={card}
          onChange={onCard}
          options={[{ value: '', label: 'All cards' }, ...cards]}
        />
      )}
      {people.length > 1 && (
        <FilterSelect
          className={`filter-pill scope-person${person ? ' is-set' : ''}`}
          ariaLabel="Cardholder"
          value={person}
          onChange={onPerson}
          options={[{ value: '', label: 'Everyone' }, ...people]}
        />
      )}
      {excludeReimbursed && onIncludeReimbursed && (
        <button
          type="button"
          className="scope-note"
          onClick={onIncludeReimbursed}
          title="Totals leave out money paid back to you. Select to count it again."
          aria-label="Reimbursed purchases are left out of totals. Count them again"
        >
          Reimbursed left out<span aria-hidden="true">×</span>
        </button>
      )}
    </div>
  );
}
