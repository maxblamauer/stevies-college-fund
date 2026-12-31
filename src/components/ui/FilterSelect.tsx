interface FilterOption {
  value: string;
  label: string;
  /** Options next to each other with the same group are listed under it as a heading */
  group?: string;
}

interface FilterSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: FilterOption[];
  className?: string;
  /** For screen readers, when the selected option alone doesn't say what it picks */
  ariaLabel?: string;
  /** Small, like the buttons beside it: the text is drawn at its own size and the real select (16px, so
   *  phones don't zoom) lies invisible on top. For dropdowns in table rows. */
  compact?: boolean;
}

export function FilterSelect({ value, onChange, options, className = 'filter-pill', ariaLabel, compact }: FilterSelectProps) {
  // Runs of options that share a group become one <optgroup>
  const runs: { group?: string; options: FilterOption[] }[] = [];
  for (const option of options) {
    const last = runs[runs.length - 1];
    if (last && option.group && last.group === option.group) last.options.push(option);
    else runs.push({ group: option.group, options: [option] });
  }
  const render = (option: FilterOption) => (
    <option key={option.value} value={option.value}>{option.label}</option>
  );
  const select = (cls: string) => (
    <select
      className={cls}
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {runs.map((run, i) => (run.group
        ? <optgroup key={`${run.group}-${i}`} label={run.group}>{run.options.map(render)}</optgroup>
        : run.options.map(render)))}
    </select>
  );
  if (!compact && !runs.some((r) => r.group)) return select(className);

  // A closed select shows only the option's own line, which would drop its group ("December 2026"):
  // show both as text, with the real select laid over it so tapping still opens the phone's own picker
  const picked = options.find((o) => o.value === value);
  const shown = picked ? (picked.group ? `${picked.group} · ${picked.label}` : picked.label) : '';
  return (
    <span className={`${className} filter-select-shell${compact ? ' is-compact' : ''}`}>
      <span className="filter-select-text" aria-hidden="true">{shown}</span>
      {select('filter-select-native')}
    </span>
  );
}
