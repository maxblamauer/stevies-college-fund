import { FilterSelect } from './FilterSelect';

interface Option { value: string; label: string }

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
  /** What "no statement picked" means on this screen */
  allStatementsLabel?: string;
  cards: Option[];
  card: string;
  onCard: (id: string) => void;
  people: Option[];
  person: string;
  onPerson: (name: string) => void;
}

/**
 * What the Dashboard and Transactions are looking at: year, statement, card and person, in the same
 * order on both. A choice made on one screen is still there on the other. Pickers with nothing to
 * choose between (one card, one person) are left out.
 */
export function ScopeBar({
  years, year, onYear, closedYears,
  statements, statement, onStatement, allStatementsLabel = 'All statements',
  cards, card, onCard, people, person, onPerson,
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
        options={[{ value: '', label: allStatementsLabel }, ...statements]}
      />
      {cards.length > 1 && (
        <FilterSelect
          className="filter-pill"
          ariaLabel="Card"
          value={card}
          onChange={onCard}
          options={[{ value: '', label: 'All cards' }, ...cards]}
        />
      )}
      {people.length > 1 && (
        <FilterSelect
          className="filter-pill"
          ariaLabel="Cardholder"
          value={person}
          onChange={onPerson}
          options={[{ value: '', label: 'Everyone' }, ...people]}
        />
      )}
    </div>
  );
}
