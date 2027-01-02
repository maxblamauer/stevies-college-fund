/**
 * Calendar: when do we spend?
 * Every day shaded by spend (a year grid, or a month grid for one statement),
 * a day's purchases, the busiest days, and patterns by weekday and day of the month.
 */
import { useBlurAmounts } from '../../../hooks/useBlurAmounts';
import { useEffect, useRef, useState } from 'react';
import { NeedsMore } from '../../../components/ui/Locked';
import { useMediaQuery } from '../../../hooks/useMediaQuery';
import type React from 'react';
import { categoryColor } from '../../../lib/appearance';
import { CardRows, Columns, HeatLegend, Legend, RankBars, RunningLines, type RunLine } from './charts';
import { MONTHS, moneyClass, dayFill, dayLevel, dayThresholds, keptPurchases, merchantTotals, runningTotal, shortDate, TRENDS_NOTE, sizeBuckets, WEEKDAYS, groupOf, isoDay, longDate, money0, parseDay, type ViewData, type ViewTxn, merchantFocus } from './data';
import { merchantNamer } from '../../../lib/merchantNames';

interface Day {
  iso: string;
  total: number;
  inRange: boolean;
}

function buildDays(start: string, end: string, totals: Map<string, number>): Day[] {
  const first = parseDay(start);
  const last = parseDay(end);
  const cursor = new Date(first);
  cursor.setDate(cursor.getDate() - cursor.getDay()); // back to Sunday
  const days: Day[] = [];
  while (cursor <= last || cursor.getDay() !== 0) {
    const iso = isoDay(cursor);
    days.push({ iso, total: totals.get(iso) ?? 0, inRange: cursor >= first && cursor <= last });
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function CalendarView({ data }: { data: ViewData }) {
  const { txns, periods, focusIndex, selectedStatement, fmt } = data;
  const blurOn = useBlurAmounts();
  const single = Boolean(selectedStatement);
  const focus = periods[focusIndex];
  const scoped: ViewTxn[] = single ? txns.filter((t) => t.statementId === selectedStatement) : txns;
  const start = single ? focus.start : periods[0].start;
  const end = single ? focus.end : periods[periods.length - 1].end;
  // Days are shaded by purchases (not ones refunded in full); refunds only come off the running totals
  const inRange = keptPurchases(scoped).filter((t) => t.transDate >= start && t.transDate <= end);

  const totals = new Map<string, number>();
  const byDay = new Map<string, ViewTxn[]>();
  for (const t of inRange) {
    totals.set(t.transDate, (totals.get(t.transDate) ?? 0) + t.amount);
    if (!byDay.has(t.transDate)) byDay.set(t.transDate, []);
    byDay.get(t.transDate)!.push(t);
  }
  const days = buildDays(start, end, totals);
  const rangeDays = days.filter((d) => d.inRange);
  const spendDays = rangeDays.filter((d) => d.total > 0);
  const cuts = dayThresholds(rangeDays.map((d) => d.total));
  const ranked = [...spendDays].sort((a, b) => b.total - a.total);
  const biggest = ranked[0];

  // This statement's running total against the one before, day by day
  const prevPeriod = focusIndex > 0 ? periods[focusIndex - 1] : null;
  const runLines: RunLine[] = [
    { name: focus.label, values: runningTotal(txns, focus), color: 'var(--chart-accent)' },
    ...(prevPeriod ? [{ name: prevPeriod.label, values: runningTotal(txns, prevPeriod), color: 'var(--text-muted)', dashed: true }] : []),
  ];
  const runNow = runLines[0].values;
  const runPrev = runLines[1]?.values;
  const midDay = Math.min(14, runNow.length) - 1;
  const runNote = runPrev
    ? (() => {
        const d = runNow[midDay] - (runPrev[midDay] ?? runPrev[runPrev.length - 1]);
        const vs = Math.abs(d) < 10 ? `about the same as ${prevPeriod?.label}` : `${money0(Math.abs(d))} ${d >= 0 ? 'more' : 'less'} than ${prevPeriod?.label}`;
        return `By day ${midDay + 1}: ${money0(runNow[midDay])}, ${vs} at the same point`;
      })()
    : `By day ${midDay + 1}: ${money0(runNow[midDay])}`;

  // Purchase sizes: many small ones, or a few big ones?
  const sizes = sizeBuckets(inRange);
  const sizeTotal = sizes.reduce((s, b) => s + b.total, 0) || 1;
  const smallShare = Math.round(((sizes[0].total + sizes[1].total) / sizeTotal) * 100);
  const smallCount = sizes[0].count + sizes[1].count;

  const nameOf = merchantNamer(txns);
  const [picked, setPicked] = useState<string | null>(null);
  // Nothing is selected until a day is picked; keyboard focus enters the grid on the biggest day
  const selectedDay = picked && totals.has(picked) ? picked : null;
  const focusDay = selectedDay ?? biggest?.iso ?? null;

  // Averages by weekday and by day of the month (zero days count, so these are typical days)
  const wdSum = Array(7).fill(0);
  const wdCount = Array(7).fill(0);
  const domSum = Array(31).fill(0);
  const domCount = Array(31).fill(0);
  for (const d of rangeDays) {
    const dt = parseDay(d.iso);
    wdSum[dt.getDay()] += d.total;
    wdCount[dt.getDay()] += 1;
    domSum[dt.getDate() - 1] += d.total;
    domCount[dt.getDate() - 1] += 1;
  }
  const wdAvg = wdSum.map((s, i) => (wdCount[i] ? s / wdCount[i] : 0));
  const domAvg = domSum.map((s, i) => (domCount[i] ? s / domCount[i] : 0));
  const topWd = wdAvg.indexOf(Math.max(...wdAvg));
  const noSpend = rangeDays.length - spendDays.length;

  // Keep the year grid scrolled to the latest weeks on small screens
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (el && el.scrollWidth > el.clientWidth + 8) el.scrollLeft = el.scrollWidth;
  }, [start, end]);

  const weeks = Math.ceil(days.length / 7);

  // Phones: the year as one month at a time, so each day is big enough to tap (a year of squares isn't)
  const phone = useMediaQuery('(max-width: 640px)');
  const firstMonth = start.slice(0, 7);
  const lastMonth = end.slice(0, 7);
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  const shownMonth = pickedMonth && pickedMonth >= firstMonth && pickedMonth <= lastMonth ? pickedMonth : lastMonth;
  const stepMonth = (by: number) => {
    const d = parseDay(`${shownMonth}-01`);
    d.setMonth(d.getMonth() + by);
    setPickedMonth(isoDay(d).slice(0, 7));
  };
  const monthEnd = isoDay(new Date(parseDay(`${shownMonth}-01`).getFullYear(), parseDay(`${shownMonth}-01`).getMonth() + 1, 0));
  const monthDays = buildDays(
    `${shownMonth}-01` < start ? start : `${shownMonth}-01`,
    monthEnd > end ? end : monthEnd,
    totals,
  );
  const dayTxns = selectedDay ? [...(byDay.get(selectedDay) ?? [])].sort((a, b) => b.amount - a.amount) : [];
  const dayTotal = selectedDay ? totals.get(selectedDay) ?? 0 : 0;
  const sameWeekday = selectedDay ? wdAvg[parseDay(selectedDay).getDay()] : 0;

  // Biggest days, with the selected day opened to show its purchases
  const listDays = ranked.slice(0, 8);
  if (selectedDay && !listDays.some((d) => d.iso === selectedDay)) {
    listDays.unshift({ iso: selectedDay, total: dayTotal, inRange: true });
  }
  const [closed, setClosed] = useState(false);
  // Picking on the calendar opens the day in the list, and brings it into view if it is off screen
  const pickDay = (iso: string) => {
    setPicked(iso);
    setClosed(false);
    requestAnimationFrame(() => {
      const row = document.getElementById(`vz-day-${iso}`);
      if (!row) return;
      const r = row.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight) {
        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        row.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'nearest' });
      }
    });
  };
  // Arrow keys move between days: one grid step is a day across in the month view, a week across in the year view
  const onGridKey = (e: React.KeyboardEvent<HTMLElement>, across: number, down: number) => {
    const dir = { ArrowRight: across, ArrowLeft: -across, ArrowDown: down, ArrowUp: -down }[e.key];
    if (!dir) return;
    const iso = (e.target as HTMLElement).dataset.iso;
    if (!iso) return;
    e.preventDefault();
    const d = parseDay(iso);
    d.setDate(d.getDate() + dir);
    const next = e.currentTarget.querySelector<HTMLElement>(`[data-iso="${isoDay(d)}"]`);
    next?.focus();
  };
  const openDay = closed ? null : selectedDay;
  // A month as a calendar: each day shaded by spend, with its date and amount
  const monthGrid = (list: Day[]) => {
    // Keyboard focus enters on the focus day, or the month's first day when that's in another month
    const tabDay = list.some((d) => d.inRange && d.iso === focusDay) ? focusDay : list.find((d) => d.inRange)?.iso;
    return (
    <div className="vz-month" onKeyDown={(e) => onGridKey(e, 1, 7)}>
      {WEEKDAYS.map((w) => <span key={w} className="vz-month-head">{w.slice(0, 3)}</span>)}
      {list.map((d) => {
        const dt = parseDay(d.iso);
        const lv = dayLevel(d.total, cuts);
        if (!d.inRange) return <span key={d.iso} className="vz-month-cell is-out">{dt.getDate()}</span>;
        return (
          <button
            key={d.iso}
            type="button"
            className={`vz-month-cell${lv >= 4 ? ' is-strong' : ''}${d.iso === selectedDay ? ' is-on' : ''}${lv === 0 ? ' is-zero' : ''}`}
            style={{ background: dayFill(lv) }}
            data-iso={d.iso}
            tabIndex={d.iso === tabDay ? 0 : -1}
            aria-disabled={d.total === 0}
            aria-pressed={d.iso === selectedDay}
            onClick={() => d.total > 0 && pickDay(d.iso)}
            aria-label={`${longDate(d.iso)}: ${d.total > 0 ? fmt(d.total) : 'no spending'}`}
          >
            <span className="vz-month-date">{dt.getDate() === 1 ? `${MONTHS[dt.getMonth()]} 1` : dt.getDate()}</span>
            <span className="vz-month-amt">{d.total > 0 ? money0(d.total) : ''}</span>
          </button>
        );
      })}
    </div>
    );
  };
  const daysPanel = (
    <section className="chart-card vz-card">
      <h3>Biggest days</h3>
      <p className="vz-sub">Select a day here or on the calendar to see what was bought</p>
      {listDays.length === 0 && <p className="vz-empty">No spending in this period.</p>}
      <ul className="vz-days">
        {listDays.map((d) => {
          const open = d.iso === openDay;
          const items = open ? dayTxns : [];
          return (
            <li key={d.iso} id={`vz-day-${d.iso}`} className={open ? 'is-open' : undefined}>
              <button
                type="button"
                className="vz-days-row"
                aria-expanded={open}
                onClick={() => {
                  if (open) setClosed(true);
                  else { setPicked(d.iso); setClosed(false); }
                }}
              >
                <span className="vz-days-date">
                  {longDate(d.iso)}
                  <span className="vz-purchase-meta">
                    {plural((byDay.get(d.iso) ?? []).length, 'purchase')}
                    {open && sameWeekday > 0 ? `, ${(d.total / sameWeekday).toFixed(1)} times a typical ${WEEKDAYS[parseDay(d.iso).getDay()]}` : ''}
                  </span>
                </span>
                <span className="vz-num money">{fmt(d.total)}</span>
                <span className="vz-days-chev" aria-hidden="true" />
              </button>
              {open && (
                <ul className="vz-days-items">
                  {items.map((t, i) => (
                    <li key={i}>
                      <button type="button" className="vz-purchase vz-link" onClick={() => data.onOpen({ date: t.transDate, merchant: merchantFocus(txns, nameOf, nameOf(t.description, t.category)) })}>
                        <span className="vz-dot" style={{ background: categoryColor(groupOf(t.category)) }} />
                        <span>
                          <span className="vz-purchase-name">{nameOf(t.description, t.category)}</span>
                          <span className="vz-purchase-meta">{t.category}{t.cardholder ? `, ${t.cardholder.split(' ')[0]}` : ''}</span>
                        </span>
                      </button>
                      <span className="vz-num money">{fmt(t.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );

  const runPanel = (
    <section key="run" className="chart-card vz-card">
      <div className="vz-card-head">
        <div>
          <h3>{prevPeriod ? `${focus.label} against ${prevPeriod.label}` : `${focus.label} day by day`}</h3>
          <p className="vz-sub">Running total through the statement. <span className="vz-money">{runNote}</span></p>
        </div>
        {runLines.length > 1 && <Legend items={runLines} />}
      </div>
      <RunningLines lines={runLines} fmt={fmt} height={single ? 260 : 330} />
    </section>
  );

  const sizePanel = (
    <section key="sizes" className="chart-card vz-card">
      <h3>Purchase sizes</h3>
      <p className="vz-sub">
        {smallCount} of {inRange.length} purchases were under $50, adding up to {smallShare}% of spending
      </p>
      <RankBars
        rows={sizes.map((b) => ({ name: b.label, value: b.total, note: `${b.count} ${b.count === 1 ? 'purchase' : 'purchases'}, ${Math.round((b.total / sizeTotal) * 100)}% of spending` }))}
        fmt={fmt}
        ordered
      />
    </section>
  );

  // The whole range in a few numbers, for the year view
  const yearTxns = scoped.filter((t) => t.transDate >= start && t.transDate <= end);
  const yearNet = yearTxns.reduce((s, t) => s + t.amount, 0);
  const yearRefunds = -yearTxns.filter((t) => t.refund).reduce((s, t) => s + t.amount, 0);
  const refundCount = yearTxns.filter((t) => t.refund).length;
  const grossBuys = inRange.reduce((s, t) => s + t.amount, 0);
  const regular = merchantTotals(inRange, nameOf).sort((a, b) => b.count - a.count)[0];
  const bigBuy = inRange.reduce<ViewTxn | null>((m, t) => (!m || t.amount > m.amount ? t : m), null);
  const topMonth = periods.reduce((m, p) => (p.total > m.total ? p : m), periods[0]);
  const yearFigures: { label: string; value: string; sub: string }[] = [
    { label: 'Spent', value: money0(yearNet), sub: `${money0(yearNet / Math.max(periods.length, 1))} a month on average` },
    { label: 'Purchases', value: inRange.length.toLocaleString('en-CA'), sub: `${money0(grossBuys / Math.max(inRange.length, 1))} on average` },
    { label: 'Refunds', value: money0(yearRefunds), sub: refundCount ? `${refundCount} refund${refundCount === 1 ? '' : 's'} and reimbursements` : 'None this year' },
    { label: 'Most visited', value: regular?.name ?? 'None', sub: regular ? `${regular.count} visits, ${money0(regular.total)}` : '' },
    { label: 'Biggest purchase', value: bigBuy ? fmt(bigBuy.amount) : '–', sub: bigBuy ? `${nameOf(bigBuy.description, bigBuy.category)}, ${shortDate(bigBuy.transDate)}` : '' },
    { label: 'Biggest month', value: topMonth.label, sub: money0(topMonth.total) },
  ];
  const yearPanel = (
    <section className="chart-card vz-card">
      <h3>The year in numbers</h3>
      <p className="vz-sub">{periods[0].label} to {periods[periods.length - 1].label}, after refunds</p>
      <dl className="vz-figures">
        {yearFigures.map((f) => (
          <div key={f.label} className="vz-figure">
            <dt className="vz-stat-label">{f.label}</dt>
            <dd className={`vz-figure-value${moneyClass(f.value)}`}>{f.value}</dd>
            <dd className={`vz-stat-sub${moneyClass(f.sub)}`}>{f.sub}</dd>
          </div>
        ))}
      </dl>
    </section>
  );

  const weekdayPanel = (
    <section key="wd" className="chart-card vz-card">
      <h3>By weekday</h3>
      <p className="vz-sub">Average spend per day</p>
      <Columns labels={WEEKDAYS.map((w) => w.slice(0, 3))} values={wdAvg} fmt={(n) => money0(n)} describe="Average spending by weekday" height={single ? 380 : 220} />
    </section>
  );

  return (
    <div className="vz-view">
      <div className="vz-stats">
        <div className="vz-stat">
          <span className="vz-stat-label">Busiest weekday</span>
          <span className="vz-stat-value">{WEEKDAYS[topWd]}</span>
          <span className="vz-stat-sub money">{money0(wdAvg[topWd])} on a typical {WEEKDAYS[topWd]}</span>
        </div>
        <div className="vz-stat">
          <span className="vz-stat-label">Typical spending day</span>
          <span className="vz-stat-value money">{fmt(median(spendDays.map((d) => d.total)))}</span>
          <span className="vz-stat-sub">median of {spendDays.length} days with spending</span>
        </div>
        <div className="vz-stat">
          <span className="vz-stat-label">No-spend days</span>
          <span className="vz-stat-value">{noSpend}</span>
          <span className="vz-stat-sub">of {rangeDays.length} days</span>
        </div>
        <div className="vz-stat">
          <span className="vz-stat-label">Biggest day</span>
          <span className="vz-stat-value money">{biggest ? fmt(biggest.total) : '–'}</span>
          <span className="vz-stat-sub">{biggest ? longDate(biggest.iso) : 'No spending yet'}</span>
        </div>
      </div>

      {single ? (
        <section className="chart-card vz-card">
            <h3>{shortDate(start)} to {shortDate(end)}</h3>
            <p className="vz-sub">Each day shaded by spend. Select a day for its purchases.</p>
            {monthGrid(days)}
            <HeatLegend><span>{spendDays.length} days with spending</span></HeatLegend>
          </section>
      ) : (
        <section className="chart-card vz-card">
          <h3>Every day</h3>
          {phone ? (
            <>
              <p className="vz-sub">Each day shaded by spend. Select one for its purchases.</p>
              <div className="vz-month-nav">
                <button type="button" className="btn btn-sm" onClick={() => stepMonth(-1)} disabled={shownMonth <= firstMonth} aria-label="Previous month">‹</button>
                <span className="vz-month-nav-label">{MONTHS[parseDay(`${shownMonth}-01`).getMonth()]} {shownMonth.slice(0, 4)}</span>
                <button type="button" className="btn btn-sm" onClick={() => stepMonth(1)} disabled={shownMonth >= lastMonth} aria-label="Next month">›</button>
              </div>
              {monthGrid(monthDays)}
            </>
          ) : (
          <>
          <p className="vz-sub">Each square is a day, shaded by spend. Select one for its purchases.</p>
          <div className="vz-year-scroll" ref={scroller}>
            <div className="vz-year" onKeyDown={(e) => onGridKey(e, 7, 1)} style={{ gridTemplateColumns: `28px repeat(${weeks}, minmax(12px, 20px))` }}>
              {(() => {
                const labels = Array.from({ length: weeks }, (_, w) => {
                  const monthStarts = days.slice(w * 7, w * 7 + 7).find((d) => parseDay(d.iso).getDate() === 1);
                  return w === 0 ? MONTHS[parseDay(start).getMonth()] : monthStarts ? MONTHS[parseDay(monthStarts.iso).getMonth()] : '';
                });
                // The first week's month only when the next month isn't right behind it, so the two don't run together
                if (labels.slice(1, 3).some(Boolean)) labels[0] = '';
                return labels.map((label, w) => (label ? <span key={`m${w}`} className="vz-year-month" style={{ gridColumn: w + 2, gridRow: 1 }}>{label}</span> : null));
              })()}
              {['Mon', 'Wed', 'Fri'].map((w, j) => (
                <span key={w} className="vz-year-wd" style={{ gridColumn: 1, gridRow: 3 + j * 2 }}>{w}</span>
              ))}
              {days.map((d, i) => {
                const lv = dayLevel(d.total, cuts);
                const pos = { gridColumn: Math.floor(i / 7) + 2, gridRow: (i % 7) + 2 };
                if (!d.inRange) return <span key={d.iso} style={pos} />;
                return (
                  <button
                    key={d.iso}
                    type="button"
                    className={`vz-year-cell${lv === 0 ? ' is-zero' : ''}${d.iso === selectedDay ? ' is-on' : ''}`}
                    style={{ ...pos, background: dayFill(lv) }}
                    data-iso={d.iso}
                    tabIndex={d.iso === focusDay ? 0 : -1}
                    aria-disabled={d.total === 0}
                    aria-pressed={d.iso === selectedDay}
                    onClick={() => d.total > 0 && pickDay(d.iso)}
                    title={blurOn ? longDate(d.iso) : `${longDate(d.iso)}: ${d.total > 0 ? fmt(d.total) : 'no spending'}`}
                    aria-label={`${longDate(d.iso)}: ${d.total > 0 ? fmt(d.total) : 'no spending'}`}
                  />
                );
              })}
            </div>
          </div>
          </>
          )}
          <HeatLegend><span className="vz-money">Busiest day {biggest ? `${longDate(biggest.iso)}, ${fmt(biggest.total)}` : '–'}</span></HeatLegend>
        </section>
      )}

      {single ? (
        <>
          {runPanel}
          <CardRows cards={[weekdayPanel, sizePanel]} />
        </>
      ) : (
        <>
          {yearPanel}
          <div className="vz-row vz-row--1-2">
            {weekdayPanel}
            <section className="chart-card vz-card">
              <h3>By day of the month</h3>
              <p className="vz-sub">Average spend on each date, across {periods.length} month{periods.length === 1 ? '' : 's'}</p>
              {periods.length < 2 ? (
                <NeedsMore note={TRENDS_NOTE}>
                  <Columns labels={domAvg.map((_, i) => String(i + 1))} values={domAvg} fmt={(n) => money0(n)} describe="Average spending by day of the month" height={220} tickEvery={5} />
                </NeedsMore>
              ) : (
                <Columns labels={domAvg.map((_, i) => String(i + 1))} values={domAvg} fmt={(n) => money0(n)} describe="Average spending by day of the month" height={220} tickEvery={5} />
              )}
            </section>
          </div>
          <CardRows cards={[runPanel, sizePanel]} />
        </>
      )}

      {daysPanel}
    </div>
  );
}
