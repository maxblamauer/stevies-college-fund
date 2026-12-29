/** Cardholders as picker options, by first name */
export function peopleOptions(names: Iterable<string>): { value: string; label: string }[] {
  return Array.from(new Set(Array.from(names).filter(Boolean)))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ value: name, label: name.split(' ')[0] || name }));
}
