/**
 * Which open billing cycle a purchase added by hand belongs to. The same rule as purchase alerts
 * (functions/src/alerts.ts cycleFor), so a purchase typed in and one from an alert land in the same
 * in-progress statement: cycles run from the day after the card's last statement to the same day
 * next month. Keep the two in step.
 */
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface Cycle { periodStart: string; periodEnd: string }

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Same day of the month, one month on; the 31st becomes the month's last day. */
function nextMonthSameDay(day: string): string {
  const y = +day.slice(0, 4);
  const m = +day.slice(5, 7);
  const d = +day.slice(8, 10);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** Null when the day is on or before the card's last statement (it belongs on that statement). */
export function cycleFor(lastPeriodEnd: string | null, day: string): Cycle | null {
  if (!ISO_DAY.test(day)) return null;
  if (!lastPeriodEnd || !ISO_DAY.test(lastPeriodEnd)) {
    const start = `${day.slice(0, 8)}01`;
    return { periodStart: start, periodEnd: addDays(nextMonthSameDay(start), -1) };
  }
  if (day <= lastPeriodEnd) return null;
  let end = lastPeriodEnd;
  for (let i = 0; i < 24; i++) {
    const next = nextMonthSameDay(end);
    if (day <= next) return { periodStart: addDays(end, 1), periodEnd: next };
    end = next;
  }
  return null;
}

/** The in-progress statement's id: the same one alerts use, so both fill one statement. */
export function openStatementId(cardProfileId: string, cycle: Cycle): string {
  return `live_${cardProfileId}_${cycle.periodStart}`;
}
