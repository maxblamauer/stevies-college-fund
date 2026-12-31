import type { CSSProperties, ReactNode } from 'react';

/**
 * One number in a row of stat cards (dashboard totals, the transactions summary): a label,
 * the figure, and a line of context under it. Sits inside a `monthly-summary-grid`.
 */
export function StatCard({ label, value, valueColor, detail, detailColor, children }: {
  label: string;
  value: ReactNode;
  /** Only for a figure whose colour carries meaning (refunds in green) */
  valueColor?: string;
  detail?: ReactNode;
  detailColor?: string;
  /** Anything below the detail line, like a link */
  children?: ReactNode;
}) {
  const tint = (c?: string): CSSProperties | undefined => (c ? { color: c } : undefined);
  return (
    <div className="monthly-summary-cell">
      <span className="monthly-summary-label">{label}</span>
      <span className="monthly-summary-value" style={tint(valueColor)}>{value}</span>
      {detail != null && detail !== false && detail !== '' && (
        <span className="monthly-summary-detail" style={tint(detailColor)}>{detail}</span>
      )}
      {children}
    </div>
  );
}
