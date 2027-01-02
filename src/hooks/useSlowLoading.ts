import { useEffect, useState } from 'react';

/**
 * True once something has been loading for longer than a moment. A loading placeholder shown for a
 * quick load (the device's copy usually comes back in tens of milliseconds) only flickers, so pages
 * show theirs only when the wait is long enough to notice.
 */
export function useSlowLoading(loading: boolean, delayMs = 300): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!loading) return;
    const t = setTimeout(() => setSlow(true), delayMs);
    return () => { clearTimeout(t); setSlow(false); };
  }, [loading, delayMs]);
  return loading && slow;
}
