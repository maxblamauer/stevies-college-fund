const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A month as two dropdowns, month and year. Works the same in every browser
 * (Safari has no month picker, and Chrome's hides earlier years behind a scroll).
 * value and onChange use 'YYYY-MM'; '' while nothing is picked.
 */
export function MonthInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [y, m] = /^\d{4}-\d{2}$/.test(value) ? value.split('-') : ['', ''];
  const now = new Date().getFullYear();
  const years: number[] = [];
  for (let yr = now + 1; yr >= now - 10; yr--) years.push(yr);
  if (y && !years.includes(Number(y))) years.push(Number(y));
  // Picking one half before the other fills the other with a sensible default
  const set = (yy: string, mm: string) => onChange(`${yy || now}-${mm || '01'}`);
  return (
    <span className="month-input" role="group" aria-label={label}>
      <select className="household-input" aria-label={`${label}: month`} value={m} onChange={(e) => set(y, e.target.value)}>
        {!m && <option value="" disabled>Month</option>}
        {MONTHS.map((name, i) => <option key={name} value={String(i + 1).padStart(2, '0')}>{name}</option>)}
      </select>
      <select className="household-input" aria-label={`${label}: year`} value={y} onChange={(e) => set(e.target.value, m)}>
        {!y && <option value="" disabled>Year</option>}
        {years.sort((a, b) => b - a).map((yr) => <option key={yr} value={String(yr)}>{yr}</option>)}
      </select>
    </span>
  );
}
