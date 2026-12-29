import { lazy, type ComponentType } from 'react';

/**
 * A screen loaded the first time it's opened. If the app was updated while this page was open, the old file
 * names are gone and loading fails: reload once to pick up the new version instead of showing a broken screen.
 */
export function lazyScreen<P extends object>(load: () => Promise<ComponentType<P>>) {
  return lazy(async () => {
    try {
      const component = await load();
      sessionStorage.removeItem('screenReloaded');
      return { default: component };
    } catch (err) {
      if (!sessionStorage.getItem('screenReloaded')) {
        sessionStorage.setItem('screenReloaded', '1');
        window.location.reload();
        return new Promise<never>(() => {});
      }
      throw err;
    }
  });
}
