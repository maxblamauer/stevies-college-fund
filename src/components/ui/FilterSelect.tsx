interface FilterOption {
  value: string;
  label: string;
}

interface FilterSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: FilterOption[];
  className?: string;
  /** For screen readers, when the selected option alone doesn't say what it picks */
  ariaLabel?: string;
}

export function FilterSelect({ value, onChange, options, className = 'filter-pill', ariaLabel }: FilterSelectProps) {
  return (
    <select
      className={className}
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
