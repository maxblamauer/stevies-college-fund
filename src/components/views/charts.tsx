import type React from 'react';
import { useBlurAmounts } from '../../lib/blurContext';
/**
 * Charts for the theme dashboards. Plain SVG and HTML sized to their container,
 * drawn to one spec: 2px gaps between touching marks, 4px rounded data ends,
 * hairline grids, labels in text colors and identity from the colored mark.
 */
import { useState, type ReactNode } from 'react';
import { dayFill, money0, niceMax, useWidth } from './data';

const fmtTick = (v: number) => (v >= 1000 ? `$${v / 1000}K` : `$${v}`);

/** Column with a rounded data end and a square baseline. Negative heights grow down. */
function colPath(x: number, base: number, w: number, h: number, r = 4): string {
  if (Math.abs(h) < 0.5) return '';
  const rr = Math.min(r, w / 2, Math.abs(h));
  if (h > 0) {
    const y = base - h;
    return `M${x},${base}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${base}Z`;
  }
  const y = base - h;
  return `M${x},${base}V${y - rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y - rr}V${base}Z`;
}

export interface Series {
  name: string;
  color: string;
  values: number[];
}

/* ── Legend ── */

/** A month column that keyboard and screen reader users can select like a button. */
function hitProps(label: string, pressed: boolean, select: () => void, focus: () => void, blur: () => void) {
  return {
    tabIndex: 0,
    role: 'button',
    'aria-label': label,
    'aria-pressed': pressed,
    onFocus: focus,
    onBlur: blur,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        select();
      }
    },
  };
}

export function Legend({ items }: { items: { name: string; color: string }[] }) {
  return (
    <ul className="vz-legend">
      {items.map((s) => (
        <li key={s.name}><span className="vz-dot" style={{ background: s.color }} />{s.name}</li>
      ))}
    </ul>
  );
}

/** Room on the right of a column chart for its average, so the label never sits on a column. */
const AVG_GUTTER = 58;

function AvgLabel({ x, y, value }: { x: number; y: number; value: number }) {
  return (
    <text x={x} y={y - 3} className="vz-ref-label">
      <tspan x={x}>Average</tspan>
      <tspan x={x} dy={13} className="vz-ref-value">{money0(value)}</tspan>
    </text>
  );
}

/* ── Stacked columns: one column per month, split by category ── */

export function StackedColumns({
  labels,
  series,
  height = 300,
  selected = -1,
  fmt,
  onSelect,
}: {
  labels: string[];
  series: Series[];
  height?: number;
  selected?: number;
  fmt: (n: number) => string;
  onSelect?: (index: number) => void;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const totals = labels.map((_, i) => series.reduce((s, ser) => s + (ser.values[i] ?? 0), 0));
  const max = niceMax(Math.max(...totals, 1));
  const avg = totals.reduce((a, b) => a + b, 0) / Math.max(totals.length, 1);
  const L = 52, R = AVG_GUTTER, T = 12, B = 28;
  const pw = Math.max(width - L - R, 10);
  const ph = height - T - B;
  const step = pw / Math.max(labels.length, 1);
  const bw = Math.min(28, step * 0.6);
  const y = (v: number) => T + ph - (v / max) * ph;
  const narrow = width < 520;
  const shown = hover ?? null;

  return (
    <div className="vz-chart" ref={ref} onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role={onSelect ? 'group' : 'img'} aria-label={`Spending by month for ${labels.length} months, split by category`}>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <g key={f}>
              <line x1={L} x2={width - R} y1={y(max * f)} y2={y(max * f)} className="vz-grid" />
              <text x={L - 8} y={y(max * f) + 4} textAnchor="end" className="vz-tick vz-tick--money">{fmtTick(max * f)}</text>
            </g>
          ))}
          {labels.map((label, i) => {
            const x = L + step * i + (step - bw) / 2;
            let acc = 0;
            const dim = hover !== null && hover !== i;
            const parts = series.map((s) => ({ s, v: s.values[i] ?? 0 })).filter((p) => p.v > 0);
            return (
              <g key={label} opacity={dim ? 0.4 : 1} onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(i)} onClick={() => onSelect?.(i)} style={{ cursor: onSelect ? 'pointer' : undefined }}>
                <rect
                  x={L + step * i + 1} y={T} width={step - 2} height={ph} rx={4}
                  className="vz-hit"
                  {...(onSelect ? hitProps(`${label}: ${fmt(totals[i])}`, i === selected, () => onSelect(i), () => setHover(i), () => setHover(null)) : {})}
                />
                {parts.map((p, j) => {
                  const h = (p.v / max) * ph;
                  const base = y(acc);
                  acc += p.v;
                  const gap = j > 0 ? 2 : 0;
                  const top = j === parts.length - 1;
                  return top ? (
                    <path key={p.s.name} d={colPath(x, base - gap, bw, h - gap)} fill={p.s.color} />
                  ) : (
                    <rect key={p.s.name} x={x} y={base - h} width={bw} height={Math.max(h - gap, 0)} fill={p.s.color} />
                  );
                })}
                {/* Phones: every other month counting back from the latest, plus the selected one, never two side by side */}
                {(!narrow || i === selected || (i % 2 === (labels.length - 1) % 2 && (selected < 0 || Math.abs(i - selected) > 1))) && (
                  <text x={x + bw / 2} y={height - 8} textAnchor="middle" className={i === selected ? 'vz-tick vz-tick--on' : 'vz-tick'}>{narrow ? label.split(' ')[0] : label}</text>
                )}
              </g>
            );
          })}
          <line x1={L} x2={width - R} y1={y(avg)} y2={y(avg)} className="vz-ref" />
          <AvgLabel x={width - R + 6} y={y(avg)} value={avg} />
        </svg>
      )}
      {shown !== null && width > 0 && (
        <div
          className="vz-tip vz-tip--side"
          // Beside the column, inside the plot, so it never covers the column or the card heading
          style={
            L + step * (shown + 1) + 200 < width
              ? { left: L + step * (shown + 1) - (step - bw) / 2 + 8, top: T }
              : { right: width - (L + step * shown + (step - bw) / 2) + 8, top: T }
          }
        >
          <div className="vz-tip-head"><span>{labels[shown]}</span><strong>{fmt(totals[shown])}</strong></div>
          {series
            .map((s) => ({ s, v: s.values[shown] ?? 0 }))
            .filter((p) => p.v > 0)
            .sort((a, b) => b.v - a.v)
            .map((p) => (
              <div key={p.s.name} className="vz-tip-row"><span><span className="vz-dot" style={{ background: p.s.color }} />{p.s.name}</span><span>{money0(p.v)}</span></div>
            ))}
        </div>
      )}
    </div>
  );
}

/* ── Columns that can go below zero (money left over per month) ── */

export function SignedColumns({
  labels,
  values,
  height = 240,
  selected = -1,
  fmt,
  onSelect,
}: {
  labels: string[];
  values: number[];
  height?: number;
  selected?: number;
  fmt: (n: number) => string;
  onSelect?: (index: number) => void;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const hi = niceMax(Math.max(...values, 1), 4);
  const loRaw = Math.min(...values, 0);
  const lo = loRaw < 0 ? -niceMax(-loRaw, 2) : 0;
  const L = 52, R = AVG_GUTTER, T = 18, B = 26;
  const pw = Math.max(width - L - R, 10);
  const ph = height - T - B;
  const y = (v: number) => T + ((hi - v) / (hi - lo)) * ph;
  const step = pw / Math.max(labels.length, 1);
  const bw = Math.min(24, step * 0.55);
  const avg = values.reduce((a, b) => a + b, 0) / Math.max(values.length, 1);
  const ticks = lo < 0 ? [lo, 0, hi / 2, hi] : [0, hi / 4, hi / 2, (3 * hi) / 4, hi];
  const focus = hover ?? selected;
  const narrow = width < 520;

  return (
    <div className="vz-chart" ref={ref} onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role={onSelect ? 'group' : 'img'} aria-label="Money left over each month">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={width - R} y1={y(t)} y2={y(t)} className={t === 0 ? 'vz-axis' : 'vz-grid'} />
              <text x={L - 8} y={y(t) + 4} textAnchor="end" className="vz-tick vz-tick--money">{(t < 0 ? '−' : '') + fmtTick(Math.abs(t))}</text>
            </g>
          ))}
          {values.map((v, i) => {
            const x = L + step * i + (step - bw) / 2;
            const on = i === focus;
            return (
              <g key={labels[i]} onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(i)} onClick={() => onSelect?.(i)} style={{ cursor: onSelect ? 'pointer' : undefined }}>
                <rect
                  x={L + step * i + 1} y={T} width={step - 2} height={ph} rx={4}
                  className="vz-hit"
                  {...(onSelect ? hitProps(`${labels[i]}: ${fmt(v)}`, i === selected, () => onSelect(i), () => setHover(i), () => setHover(null)) : {})}
                />
                <path d={colPath(x, y(0), bw, y(0) - y(v))} className={v >= 0 ? 'vz-pos' : 'vz-neg'} opacity={focus >= 0 && !on ? 0.45 : 1} />
                {on && (
                  <text x={x + bw / 2} y={v >= 0 ? y(v) - 6 : y(v) + 14} textAnchor="middle" className="vz-value">{fmt(v)}</text>
                )}
                {(!narrow || on || (i % 2 === labels.length % 2 && Math.abs(i - focus) > 1)) && (
                  <text x={x + bw / 2} y={height - 8} textAnchor="middle" className={on ? 'vz-tick vz-tick--on' : 'vz-tick'}>{narrow ? labels[i].split(' ')[0] : labels[i]}</text>
                )}
              </g>
            );
          })}
          <line x1={L} x2={width - R} y1={y(avg)} y2={y(avg)} className="vz-ref" />
          <AvgLabel x={width - R + 6} y={y(avg)} value={avg} />
        </svg>
      )}
    </div>
  );
}

/* ── Simple columns with the top one highlighted (weekdays, days of the month) ── */

export function Columns({
  labels,
  values,
  height = 200,
  fmt,
  describe,
  tickEvery = 1,
}: {
  labels: string[];
  values: number[];
  height?: number;
  fmt: (n: number) => string;
  describe: string;
  tickEvery?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...values, 1);
  const top = values.indexOf(Math.max(...values));
  const L = 4, R = 4, T = 22, B = 24;
  const pw = Math.max(width - L - R, 10);
  const ph = height - T - B;
  const step = pw / Math.max(labels.length, 1);
  const bw = Math.min(24, step * 0.62);
  const focus = hover ?? top;

  return (
    <div className="vz-chart" ref={ref} onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={describe}>
          <line x1={L} x2={width - R} y1={T + ph} y2={T + ph} className="vz-axis" />
          {values.map((v, i) => {
            const h = (v / max) * ph;
            const x = L + step * i + (step - bw) / 2;
            return (
              <g key={labels[i]} onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(i)}>
                <rect x={L + step * i} y={T} width={step} height={ph} fill="transparent" />
                <path d={colPath(x, T + ph, bw, h, Math.min(4, bw / 3))} className={i === top ? 'vz-accent' : 'vz-muted'} />
                {i === focus && <text x={Math.min(Math.max(x + bw / 2, 24), width - 24)} y={T + ph - h - 8} textAnchor="middle" className="vz-value">{fmt(v)}</text>}
                {(i % tickEvery === 0 || i === focus) && (
                  <text x={x + bw / 2} y={height - 8} textAnchor="middle" className={i === focus ? 'vz-tick vz-tick--on' : 'vz-tick'}>{labels[i]}</text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

/* ── Change against the usual: bars either side of a center line ── */

export interface DiffRow {
  name: string;
  color: string;
  value: number;
  usual: number;
}

export function DiffBars({ rows, onSelect }: { rows: DiffRow[]; onSelect?: (name: string) => void }) {
  const maxDiff = Math.max(...rows.map((r) => Math.abs(r.value - r.usual)), 1);
  return (
    <ul className="vz-diff vz-diff--table">
      <li className="vz-diff-head" aria-hidden="true">
        <span>Category</span>
        <span className="vz-diff-head-track"><span>Less</span><span>More</span></span>
        <span className="vz-diff-head-num">Change</span>
        <span className="vz-diff-head-num">Amount</span>
      </li>
      {rows.map((r) => {
        const d = r.value - r.usual;
        const w = (Math.abs(d) / maxDiff) * 50;
        const pct = r.usual > 0 ? (d / r.usual) * 100 : null;
        return (
          <li key={r.name}>
            <button type="button" className="vz-diff-row" onClick={() => onSelect?.(r.name)}>
              <span className="vz-diff-name"><span className="vz-dot" style={{ background: r.color }} />{r.name}</span>
              <span className="vz-diff-track" aria-hidden="true">
                <span className={`vz-diff-bar ${d >= 0 ? 'vz-diff-bar--up' : 'vz-diff-bar--down'}`} style={{ width: `${w}%` }} />
              </span>
              <span className="vz-diff-sub">{pct === null ? 'new' : `${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%`}</span>
              <span className={`vz-diff-amt ${d >= 0.5 ? 'vz-diff-val is-up' : d <= -0.5 ? 'vz-diff-val is-down' : 'vz-diff-val'}`}>{d >= 0 ? '+' : '−'}{money0(Math.abs(d))}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/* ── Month-by-category grid: each row shaded against its own busiest month ── */

export interface GridRow {
  name: string;
  color: string;
  values: number[];
  total: number;
}

export function CategoryGrid({
  labels,
  rows,
  selected = -1,
  onSelect,
  fmt,
}: {
  labels: string[];
  rows: GridRow[];
  selected?: number;
  onSelect?: (name: string) => void;
  fmt: (n: number) => string;
}) {
  const blurOn = useBlurAmounts();
  // Shade each cell between the row's quietest and busiest month
  const shade = (v: number, min: number, max: number) => (v <= 0 ? 0 : 8 + (max > min ? (v - min) / (max - min) : 1) * 64);
  return (
    <div className="vz-grid-wrap">
      <table className="vz-cat-grid">
        <thead>
          <tr>
            <th scope="col" className="vz-cat-grid-name">Category</th>
            {labels.map((l, i) => <th key={l} scope="col" className={i === selected ? 'is-on' : undefined}>{l}</th>)}
            <th scope="col" className="vz-cat-grid-total">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const live = r.values.filter((v) => v > 0);
            const max = Math.max(...live, 1);
            const min = Math.min(...live, max);
            return (
              <tr key={r.name} onClick={() => onSelect?.(r.name)}>
                <th scope="row" className="vz-cat-grid-name">
                  {onSelect ? (
                    <button type="button" className="vz-cat-grid-btn" onClick={(e) => { e.stopPropagation(); onSelect(r.name); }}>
                      <span className="vz-dot" style={{ background: r.color }} />{r.name}
                    </button>
                  ) : (
                    <><span className="vz-dot" style={{ background: r.color }} />{r.name}</>
                  )}
                </th>
                {r.values.map((v, i) => {
                  const pct = shade(v, min, max);
                  return (
                    <td
                      key={labels[i]}
                      className={`${i === selected ? 'is-on ' : ''}${pct >= 56 ? 'is-strong' : ''}`}
                      style={pct ? { background: `color-mix(in oklab, var(--chart-accent) ${pct.toFixed(0)}%, transparent)` } : undefined}
                      title={blurOn ? `${r.name}, ${labels[i]}` : `${r.name}, ${labels[i]}: ${fmt(v)}`}
                    >
                      {v > 0 ? money0(v) : '–'}
                    </td>
                  );
                })}
                <td className="vz-cat-grid-total">{money0(r.total)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ── Segmented bar: one whole split into parts, with its legend ── */

export function SegmentBar({ parts, total, fmt }: { parts: { name: string; value: number; color: string }[]; total: number; fmt: (n: number) => string }) {
  const blurOn = useBlurAmounts();
  if (total <= 0) return null;
  return (
    <div>
      <div className="vz-seg" role="img" aria-label={parts.map((p) => `${p.name} ${fmt(p.value)}`).join(', ')}>
        {parts.filter((p) => p.value > 0).map((p) => {
          const pct = (p.value / total) * 100;
          return (
            <span key={p.name} style={{ flexGrow: p.value, background: p.color }} title={blurOn ? p.name : `${p.name}: ${fmt(p.value)}`}>
              {pct >= 12 && <span className="vz-seg-label">{pct.toFixed(0)}%</span>}
            </span>
          );
        })}
      </div>
      <ul className="vz-rows">
        {parts.map((p) => (
          <li key={p.name}><span><span className="vz-dot" style={{ background: p.color }} />{p.name}</span><span className="vz-num">{fmt(p.value)}</span></li>
        ))}
      </ul>
    </div>
  );
}

/* ── Flow list: the phone version of the Sankey. One split bar, then each part with its pieces indented under it ── */

export interface FlowGroup {
  name: string;
  value: number;
  color: string;
  children?: { name: string; value: number; color?: string; onSelect?: () => void }[];
}

export function FlowList({ title, groups, total, fmt }: { title: React.ReactNode; groups: FlowGroup[]; total: number; fmt: (n: number) => string }) {
  if (total <= 0) return null;
  const pct = (v: number, of: number) => `${of > 0 ? Math.round((v / of) * 100) : 0}%`;
  return (
    <div className="vz-flowlist">
      <div className="vz-flowlist-head">{title}</div>
      <div className="vz-flowlist-bar" role="img" aria-label={groups.map((g) => `${g.name} ${pct(g.value, total)}`).join(', ')}>
        {groups.filter((g) => g.value > 0).map((g) => <span key={g.name} style={{ flexGrow: g.value, background: g.color }} />)}
      </div>
      <ul className="vz-flowlist-rows">
        <li className="vz-flowlist-row vz-flowlist-head" aria-hidden="true">
          <span>Where it went</span>
          <span>Amount</span>
          <span>Share</span>
        </li>
        {groups.map((g) => (
          <li key={g.name}>
            <div className="vz-flowlist-row vz-flowlist-row--group">
              <span className="vz-flowlist-name"><span className="vz-dot" style={{ background: g.color }} />{g.name}</span>
              <span className="vz-num">{fmt(g.value)}</span>
              <span className="vz-flowlist-pct">{pct(g.value, total)}</span>
            </div>
            {g.children && g.children.length > 0 && (
              <ul className="vz-flowlist-kids">
                {g.children.map((c) => {
                  const body = (
                    <>
                      <span className="vz-flowlist-name">
                        {c.color && <span className="vz-dot" style={{ background: c.color }} />}
                        {c.name}
                      </span>
                      <span className="vz-num">{fmt(c.value)}</span>
                      <span className="vz-flowlist-pct">{pct(c.value, g.value)}</span>
                    </>
                  );
                  return (
                    <li key={c.name}>
                      {c.onSelect
                        ? <button type="button" className="vz-flowlist-row vz-flowlist-row--btn" onClick={c.onSelect}>{body}</button>
                        : <div className="vz-flowlist-row">{body}</div>}
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ── Sankey: money flowing left to right through up to four columns ── */

export interface FlowNode {
  id: string;
  label: string;
  column: number;
  color: string;
  /** Emphasized nodes carry a bold label and their share of the total. */
  strong?: boolean;
  /** Clicking the node opens its transactions */
  onSelect?: () => void;
  /** Last column only: draw the node as this round picture, with its band narrowing into it */
  badge?: string;
}
export interface FlowLink {
  from: string;
  to: string;
  value: number;
}

export function Sankey({ nodes, links, total, height = 360, fmt }: { nodes: FlowNode[]; links: FlowLink[]; total: number; height?: number; fmt: (n: number) => string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [lit, setLit] = useState<string | null>(null);
  // The band under the pointer, and where to show its amount
  const [tip, setTip] = useState<{ link: FlowLink; x: number; y: number } | null>(null);
  const nodeW = 10;
  const cols = Math.max(...nodes.map((n) => n.column)) + 1;
  const leftPad = 96;
  const rightPad = 200;
  const colX = (c: number) => leftPad + (c / Math.max(cols - 1, 1)) * Math.max(width - leftPad - rightPad - nodeW, 10);
  const value = (id: string) => Math.max(
    links.filter((l) => l.to === id).reduce((s, l) => s + l.value, 0),
    links.filter((l) => l.from === id).reduce((s, l) => s + l.value, 0),
  );
  // Room each node needs: the last column a label row, the middle column a label line above the node.
  // A dollar stays the same height in every column; the scale shrinks until the tallest column fits.
  const gap = 10;
  // Middle labels are two lines (name, then amount) above the node, ending at its left edge
  const tagH = 42;
  const isMid = (c: number) => c > 0 && c < cols - 1;
  const badgeD = 72;
  const room = (n: FlowNode, k: number) => {
    const h = Math.max(value(n.id) * k, 3);
    if (n.badge) return badgeD;
    if (n.column === cols - 1) return Math.max(h, 22);
    return isMid(n.column) ? h + tagH : h;
  };
  const extent = (k: number) => Math.max(...Array.from({ length: cols }, (_, c) => {
    const col = nodes.filter((n) => n.column === c);
    return col.reduce((s, n) => s + room(n, k), 0) + gap * Math.max(col.length - 1, 0);
  }));
  // The money scale comes from the columns that are mostly band (income and the middle).
  // The last column is mostly fixed-height label rows: it makes the chart taller instead of thinning every band.
  let k = height / Math.max(total, 1);
  for (let c = 0; c < cols - 1; c++) {
    const col = nodes.filter((n) => n.column === c);
    const sum = col.reduce((s, n) => s + value(n.id), 0);
    const overhead = col.reduce((s, n) => s + room(n, 0) - 3, 0) + gap * Math.max(col.length - 1, 0);
    if (sum > 0) k = Math.min(k, Math.max(height - overhead, height * 0.4) / sum);
  }
  const h0 = Math.max(height, extent(k));
  const pos = new Map<string, { x: number; y: number; h: number; out: number; inn: number }>();
  const place = (n: FlowNode, top: number) => {
    const h = n.badge ? badgeD : Math.max(value(n.id) * k, 3);
    const r = room(n, k);
    // Middle nodes sit under their label line; last-column nodes centre in their label row
    const y = isMid(n.column) ? top + tagH : top + (r - h) / 2;
    // A badge is centred on its column line, so its label has room on the right
    pos.set(n.id, { x: n.badge ? colX(n.column) + nodeW / 2 - badgeD / 2 : colX(n.column), y, h, out: 0, inn: 0 });
  };
  for (let c = 0; c < cols - 1; c++) {
    const col = nodes.filter((n) => n.column === c);
    const sum = col.reduce((s, n) => s + room(n, k), 0) + gap * Math.max(col.length - 1, 0);
    let yy = (h0 - sum) / 2;
    for (const n of col) { place(n, yy); yy += room(n, k) + gap; }
  }
  // Last column: each parent's pieces form a block centred on the parent, so bands run mostly level.
  // Blocks keep their order and are nudged apart where they would overlap, then the whole column is kept in view.
  const lastCol = nodes.filter((n) => n.column === cols - 1);
  const parentOf = (n: FlowNode) => links.find((l) => l.to === n.id)?.from ?? '';
  const blocks: { parent: string; items: FlowNode[]; size: number; top: number }[] = [];
  for (const n of lastCol) {
    const par = parentOf(n);
    const b = blocks[blocks.length - 1];
    if (b && b.parent === par) b.items.push(n);
    else blocks.push({ parent: par, items: [n], size: 0, top: 0 });
  }
  for (const b of blocks) {
    b.size = b.items.reduce((s, n) => s + room(n, k), 0) + gap * (b.items.length - 1);
    const pp = pos.get(b.parent);
    b.top = pp ? pp.y + pp.h / 2 - b.size / 2 : 0;
  }
  for (let i = 1; i < blocks.length; i++) blocks[i].top = Math.max(blocks[i].top, blocks[i - 1].top + blocks[i - 1].size + gap * 2);
  const overflow = blocks.length ? blocks[blocks.length - 1].top + blocks[blocks.length - 1].size - h0 : 0;
  if (overflow > 0) for (const b of blocks) b.top -= overflow;
  const under = blocks.length ? -blocks[0].top : 0;
  if (under > 0) for (const b of blocks) b.top += under;
  for (const b of blocks) {
    let yy = b.top;
    for (const n of b.items) { place(n, yy); yy += room(n, k) + gap; }
  }
  // Blocks pushed apart can run past the planned height: grow the chart to fit (plus the badge ring)
  const svgH = Math.max(h0, ...[...pos.values()].map((p) => p.y + p.h + 4));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const touches = (l: FlowLink) => !lit || l.from === lit || l.to === lit;

  return (
    <div className="vz-chart vz-sankey" ref={ref} onMouseLeave={() => { setLit(null); setTip(null); }}>
      {width > 0 && (
        <>
          <svg width={width} height={svgH} role="img" aria-label={`Where ${fmt(total)} went`}>
            {links.map((l) => {
              const a = pos.get(l.from);
              const b = pos.get(l.to);
              const to = nodeById.get(l.to);
              if (!a || !b || !to || l.value <= 0) return null;
              const h = l.value * k;
              const y0 = a.y + a.out;
              a.out += h;
              // Into a badge the band narrows to fit the circle; otherwise it keeps its width
              const h1 = to.badge ? Math.min(h, badgeD * 0.6) : h;
              const y1 = to.badge ? b.y + (badgeD - h1) / 2 : b.y + b.inn;
              b.inn += h1;
              const x0 = a.x + nodeW;
              const x1 = to.badge ? b.x + badgeD / 2 : b.x;
              const mx = (x0 + x1) / 2;
              return (
                <path
                  key={`${l.from}-${l.to}`}
                  className={`vz-flow${tip?.link === l ? ' is-lit' : lit ? (touches(l) ? ' is-lit' : ' is-dim') : ''}`}
                  d={`M${x0},${y0}C${mx},${y0} ${mx},${y1} ${x1},${y1}V${y1 + h1}C${mx},${y1 + h1} ${mx},${y0 + h} ${x0},${y0 + h}Z`}
                  style={{ fill: to.color }}
                  onMouseMove={(e) => {
                    const r = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
                    setLit(null);
                    setTip({ link: l, x: e.clientX - r.left, y: e.clientY - r.top });
                  }}
                  onMouseLeave={() => setTip(null)}
                />
              );
            })}
            {nodes.map((n) => {
              const p = pos.get(n.id);
              if (!p) return null;
              const cy = p.y + p.h / 2;
              const last = n.column === cols - 1;
              const first = n.column === 0;
              const v = value(n.id);
              const dim = lit && lit !== n.id && !links.some((l) => (l.from === lit && l.to === n.id) || (l.to === lit && l.from === n.id));
              return (
                <g
                  key={n.id}
                  className={`vz-node-g${dim ? ' is-dim' : ''}${n.onSelect ? ' is-link' : ''}`}
                  onMouseEnter={() => setLit(n.id)}
                  {...(n.onSelect ? { ...hitProps(`${n.label}: ${money0(v)}, show transactions`, false, n.onSelect, () => setLit(n.id), () => setLit(null)), onClick: n.onSelect } : {})}
                >
                  {/* A generous invisible target: the node and its label row */}
                  <rect className="vz-hit" x={p.x - (first ? leftPad : 4)} y={cy - 12} width={last ? width - p.x : nodeW + (first ? leftPad + 4 : 8)} height={24} />
                  {n.badge ? (
                    <>
                      <image href={n.badge} x={p.x} y={p.y} width={badgeD} height={badgeD} style={{ clipPath: 'circle(50%)' }} />
                    </>
                  ) : (
                    <rect x={p.x} y={p.y} width={nodeW} height={p.h} rx={3} style={{ fill: n.color }} />
                  )}
                  {first && (
                    <>
                      <text x={p.x - 8} y={cy - 2} textAnchor="end" className="vz-node">{n.label}</text>
                      <text x={p.x - 8} y={cy + 14} textAnchor="end" className="vz-node-sub">{money0(v)}</text>
                    </>
                  )}
                  {last && (
                    <>
                      {n.badge ? (
                        <>
                          <text x={p.x + badgeD + 10} y={cy - 2} className="vz-node vz-node--strong">{n.label}</text>
                          <text x={p.x + badgeD + 10} y={cy + 14} className="vz-node-sub">{money0(v)}</text>
                        </>
                      ) : (
                        <>
                          <text x={p.x + nodeW + 8} y={cy + 4} className="vz-node">{n.label}</text>
                          <text x={width - 2} y={cy + 4} textAnchor="end" className="vz-node-sub">{money0(v)}</text>
                        </>
                      )}
                    </>
                  )}
                </g>
              );
            })}
          </svg>
          {tip && (() => {
            const from = nodeById.get(tip.link.from);
            const to = nodeById.get(tip.link.to);
            const ofIncome = (tip.link.value / Math.max(total, 1)) * 100;
            const fromTotal = value(tip.link.from);
            const ofSource = fromTotal > 0 && from?.column !== 0 ? (tip.link.value / fromTotal) * 100 : null;
            // Stay inside the chart: flip to the left of the pointer near the right edge
            const left = tip.x + 220 > width ? { right: width - tip.x + 12 } : { left: tip.x + 12 };
            return (
              <div className="vz-tip vz-tip--side vz-tip--flow" style={{ ...left, top: tip.y }}>
                <div className="vz-tip-head"><span>{to?.label}</span><strong>{fmt(tip.link.value)}</strong></div>
                <div className="vz-tip-row"><span>Share of income</span><span>{ofIncome.toFixed(0)}%</span></div>
                {ofSource !== null && <div className="vz-tip-row"><span>Share of {from?.label.toLowerCase()}</span><span>{ofSource.toFixed(0)}%</span></div>}
              </div>
            );
          })()}
          {/* Middle labels: one line above each node, in the space kept for it, never over a band */}
          {nodes.filter((n) => isMid(n.column)).map((n) => {
            const p = pos.get(n.id);
            if (!p) return null;
            const v = value(n.id);
            return (
              <span
                key={n.id}
                className={`vz-node-tag${n.strong ? ' vz-node-tag--strong' : ''}`}
                style={{ left: p.x - 8, top: p.y - 6 }}
                onMouseEnter={() => setLit(n.id)}
              >
                <span className="vz-node-tag-label">{n.label}</span>
                <span className="vz-node-tag-sub">{money0(v)}{n.strong ? `, ${((v / Math.max(total, 1)) * 100).toFixed(0)}%` : ''}</span>
              </span>
            );
          })}
        </>
      )}
    </div>
  );
}

/* ── Day heatmaps ── */


export function HeatLegend({ children }: { children?: ReactNode }) {
  return (
    <div className="vz-heat-legend">
      <span className="vz-heat-scale">
        Less
        {[0, 1, 2, 3, 4].map((l) => <span key={l} className={`vz-heat-swatch${l === 0 ? ' is-empty' : ''}`} style={{ background: dayFill(l) }} />)}
        More
      </span>
      {children}
    </div>
  );
}

/* ── Cards in rows of two; an odd one out takes the full width so no row is half empty ── */

export function CardRows({ cards }: { cards: (ReactNode | null | false)[] }) {
  const live = cards.filter(Boolean) as ReactNode[];
  const rows: ReactNode[][] = [];
  for (let i = 0; i < live.length; i += 2) rows.push(live.slice(i, i + 2));
  return (
    <>
      {rows.map((r, i) => (r.length === 2 ? <div key={i} className="vz-row vz-row--2">{r}</div> : <div key={i}>{r}</div>))}
    </>
  );
}

/* ── Running totals through a statement, this one against the last ── */

export interface RunLine {
  name: string;
  values: number[];
  color: string;
  dashed?: boolean;
}

export function RunningLines({ lines, height = 240, fmt }: { lines: RunLine[]; height?: number; fmt: (n: number) => string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const days = Math.max(...lines.map((l) => l.values.length), 1);
  // Four or five gridlines, whichever leaves less empty space above the lines
  const top = Math.max(...lines.map((l) => l.values[l.values.length - 1] ?? 0), 1);
  const steps = niceMax(top, 5) < niceMax(top, 4) ? 5 : 4;
  const max = niceMax(top, steps);
  const L = 52, R = 16, T = 12, B = 28;
  const pw = Math.max(width - L - R, 10);
  const ph = height - T - B;
  const x = (i: number) => L + (days > 1 ? (i / (days - 1)) * pw : 0);
  const y = (v: number) => T + ph - (v / max) * ph;
  const path = (vals: number[]) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const tickDays = [1, ...[7, 14, 21, 28].filter((d) => d < days - 3), days];
  const at = (i: number) => {
    const rect = ref.current?.getBoundingClientRect();
    return rect ? Math.round(((i - rect.left - L) / pw) * (days - 1)) : 0;
  };
  const move = (e: React.PointerEvent) => setHover(Math.min(Math.max(at(e.clientX), 0), days - 1));

  return (
    <div className="vz-chart" ref={ref} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={lines.map((l) => `${l.name}: ${fmt(l.values[l.values.length - 1] ?? 0)}`).join(', ')}>
          {Array.from({ length: steps + 1 }, (_, k) => k / steps).map((f) => (
            <g key={f}>
              <line x1={L} x2={width - R} y1={y(max * f)} y2={y(max * f)} className={f === 0 ? 'vz-axis' : 'vz-grid'} />
              <text x={L - 8} y={y(max * f) + 4} textAnchor="end" className="vz-tick vz-tick--money">{fmtTick(max * f)}</text>
            </g>
          ))}
          {tickDays.map((d) => (
            <text key={d} x={x(d - 1)} y={height - 8} textAnchor={d === 1 ? 'start' : d === days ? 'end' : 'middle'} className="vz-tick">Day {d}</text>
          ))}
          {[...lines].reverse().map((l) => (
            <path key={l.name} d={path(l.values)} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={l.dashed ? '4 4' : undefined} style={{ stroke: l.color }} />
          ))}
          {hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={T} y2={T + ph} className="vz-ref" />
              {lines.map((l) => (l.values[hover] !== undefined ? <circle key={l.name} cx={x(hover)} cy={y(l.values[hover])} r={4} className="vz-halo" style={{ fill: l.color }} /> : null))}
            </g>
          )}
        </svg>
      )}
      {hover !== null && width > 0 && (
        <div className="vz-tip vz-tip--side" style={x(hover) + 200 < width ? { left: x(hover) + 12, top: T } : { right: width - x(hover) + 12, top: T }}>
          <div className="vz-tip-head"><span>By day {hover + 1}</span></div>
          {lines.map((l) => (
            <div key={l.name} className="vz-tip-row">
              <span><span className="vz-dot" style={{ background: l.color }} />{l.name}</span>
              <span>{l.values[hover] !== undefined ? fmt(l.values[hover]) : '–'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Ranked horizontal bars with a figure and a note (merchants, purchase sizes) ── */

export interface RankRow {
  name: string;
  value: number;
  /** Refunded, drawn hatched after the bar. */
  refunded?: number;
  note?: string;
  color?: string;
  onSelect?: () => void;
}

export function RankBars({ rows, fmt, max, ordered }: { rows: RankRow[]; fmt: (n: number) => string; max?: number; ordered?: boolean }) {
  const top = max ?? Math.max(...rows.map((r) => r.value + (r.refunded ?? 0)), 1);
  return (
    <ul className={ordered ? 'vz-rank vz-rank--ordered' : 'vz-rank'}>
      {rows.map((r) => {
        const body = (
          <>
            <span className="vz-rank-head">
              <span className="vz-rank-name">{r.color && <span className="vz-dot" style={{ background: r.color }} />}{r.name}</span>
              <span className="vz-num">{fmt(r.value)}</span>
            </span>
            <span className="vz-rank-track" aria-hidden="true">
              <span className="vz-rank-bar" style={{ width: `${Math.max((r.value / top) * 100, r.value > 0 ? 1.5 : 0)}%` }} />
              {(r.refunded ?? 0) > 0 && <span className="vz-rank-refund" style={{ width: `${((r.refunded ?? 0) / top) * 100}%` }} />}
            </span>
            {r.note && <span className="vz-rank-note">{r.note}</span>}
          </>
        );
        return (
          <li key={r.name}>
            {r.onSelect ? <button type="button" className="vz-rank-row vz-rank-row--btn" onClick={r.onSelect}>{body}</button> : <div className="vz-rank-row">{body}</div>}
          </li>
        );
      })}
    </ul>
  );
}

/* ── Budget against actual: the bar is what was spent, the tick is the budget ── */

export interface BudgetRow {
  name: string;
  color: string;
  actual: number;
  budget: number;
}

export function BudgetBars({ rows, fmt, onSelect }: { rows: BudgetRow[]; fmt: (n: number) => string; onSelect?: (name: string) => void }) {
  const top = Math.max(...rows.map((r) => Math.max(r.actual, r.budget)), 1) * 1.05;
  return (
    <ul className="vz-budget">
      {rows.map((r) => {
        const over = r.actual > r.budget;
        const left = r.budget - r.actual;
        return (
          <li key={r.name}>
            <button type="button" className="vz-budget-row" onClick={() => onSelect?.(r.name)}>
              <span className="vz-rank-head">
                <span className="vz-rank-name"><span className="vz-dot" style={{ background: r.color }} />{r.name}</span>
                <span className={over ? 'vz-budget-amt is-over' : 'vz-budget-amt'}>
                  {over ? `${money0(-left)} over` : `${money0(left)} left`}
                </span>
              </span>
              <span className="vz-budget-track" aria-hidden="true">
                <span className={over ? 'vz-budget-bar is-over' : 'vz-budget-bar'} style={{ width: `${(r.actual / top) * 100}%` }} />
                <span className="vz-budget-tick" style={{ left: `${(r.budget / top) * 100}%` }} />
              </span>
              <span className="vz-rank-note">{fmt(r.actual)} of {fmt(r.budget)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/* ── Two people side by side per category: bars grow out from the middle ── */

export interface MirrorRow {
  name: string;
  color: string;
  a: number;
  b: number;
}

export function MirrorBars({ aName, bName, rows, onSelect }: { aName: string; bName: string; rows: MirrorRow[]; onSelect?: (name: string) => void }) {
  const top = Math.max(...rows.flatMap((r) => [r.a, r.b]), 1);
  return (
    <div className="vz-mirror">
      <div className="vz-mirror-head" aria-hidden="true">
        <span>{aName}</span>
        <span />
        <span>{bName}</span>
      </div>
      <ul>
        {rows.map((r) => (
          <li key={r.name}>
            <button
              type="button"
              className="vz-mirror-row"
              onClick={() => onSelect?.(r.name)}
              aria-label={`${r.name}: ${aName} ${money0(r.a)}, ${bName} ${money0(r.b)}`}
            >
              <span className="vz-mirror-side vz-mirror-side--a">
                <span className="vz-mirror-val">{r.a > 0 ? money0(r.a) : ''}</span>
                <span className="vz-mirror-bar vz-mirror-bar--a" style={{ width: `${(r.a / top) * 100}%` }} />
              </span>
              <span className="vz-mirror-name"><span className="vz-dot" style={{ background: r.color }} />{r.name}</span>
              <span className="vz-mirror-side">
                <span className="vz-mirror-bar vz-mirror-bar--b" style={{ width: `${(r.b / top) * 100}%` }} />
                <span className="vz-mirror-val">{r.b > 0 ? money0(r.b) : ''}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
