/**
 * The demo (`npm run demo`: made-up data, no sign-in) turns sharing off: no invites, role changes,
 * removing or leaving, handing on or deleting the household, or deleting an account. The demo's
 * stand-in database refuses them too (demo/fakeFirestore.ts). Never set in the real build.
 */
export const IS_DEMO = import.meta.env.VITE_DEMO === '1';

export const SHARING_OFF = 'Sharing is turned off in the demo: no inviting, removing or deleting.';

/** In the demo, says sharing is off and returns true, so the caller stops */
export function sharingOffInDemo(notify: (text: string) => void): boolean {
  if (IS_DEMO) notify(SHARING_OFF);
  return IS_DEMO;
}
