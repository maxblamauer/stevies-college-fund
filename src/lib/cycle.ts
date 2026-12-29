/** Calendar-day sums for billing cycles, on local YYYY-MM-DD dates (noon, so DST never shifts a day). */

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / 86_400_000);
}

export function addDaysIso(day: string, n: number): string {
  const d = new Date(Date.parse(`${day}T12:00:00`) + n * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Jan 3" */
export function shortDay(day: string): string {
  return `${SHORT_MONTHS[+day.slice(5, 7) - 1]} ${+day.slice(8, 10)}`;
}

/** Where a cycle still being added to stands on `today` */
export function cycleProgress(periodStart: string, periodEnd: string, today = todayIso()) {
  const ended = today > periodEnd;
  const daysLeft = Math.max(0, daysBetween(today, periodEnd));
  // Days of the cycle gone, counting today (all of them once it has ended)
  const daysIn = Math.min(daysBetween(periodStart, periodEnd) + 1, Math.max(1, daysBetween(periodStart, today) + 1));
  return { ended, daysLeft, daysIn };
}

/** The last day to count in an earlier cycle, to compare like with like: the same number of days in */
export function sameDayIn(prevPeriodStart: string, daysIn: number): string {
  return addDaysIso(prevPeriodStart, daysIn - 1);
}
