import { useSyncExternalStore } from 'react';

/** True while the media query matches, e.g. useMediaQuery('(max-width: 640px)') for phones */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
