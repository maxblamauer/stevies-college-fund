import { useEffect, useState } from 'react';
import stevieMark from '../../assets/stevie-logo-mark-sm.png';

const LINES = ['Fetching your statements', 'Sniffing out the receipts', 'Counting the treats', 'Digging up the numbers'];

/** Stevie's loading badge: a ring runs around him while he bobs, with a rotating line of dog puns underneath. */
export function StevieLoader({ size = 'lg', label }: { size?: 'sm' | 'lg'; label?: string }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (label) return;
    const t = setInterval(() => setI((n) => (n + 1) % LINES.length), 2400);
    return () => clearInterval(t);
  }, [label]);

  return (
    <div className={`stevie-loader stevie-loader--${size}`} role="status" aria-live="polite">
      <div className="stevie-loader-badge">
        <svg className="stevie-loader-ring" viewBox="0 0 100 100" aria-hidden="true">
          <circle className="stevie-loader-track" cx="50" cy="50" r="46" />
          <circle className="stevie-loader-arc" cx="50" cy="50" r="46" pathLength="100" />
        </svg>
        <img className="stevie-loader-img" src={stevieMark} alt="" />
      </div>
      <p className="stevie-loader-text" key={label ?? i}>{label ?? LINES[i]}</p>
    </div>
  );
}
