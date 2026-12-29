/** Demo mode only: firebase/app and firebase/functions stand-ins. */
export const initializeApp = () => ({ name: 'demo' });
export const getFunctions = () => ({});
export function httpsCallable(_functions: unknown, name: string) {
  return async () => {
    throw Object.assign(new Error(`${name} isn't available in the demo`), { code: 'functions/unavailable' });
  };
}
