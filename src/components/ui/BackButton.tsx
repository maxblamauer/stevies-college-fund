/** "‹ Dashboard": the way back from a page. A `phone-only` class hides it on wide screens, where the tabs show the way */
export function BackButton({ label, onClick, className = '' }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button type="button" className={`txn-back ${className}`.trim()} onClick={onClick} aria-label={`Back to ${label}`}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 3L5 8l5 5" /></svg>
      {label}
    </button>
  );
}
