/** Demo mode only: firebase/app and firebase/functions stand-ins. */
export const initializeApp = () => ({ name: 'demo' });
export const getFunctions = () => ({});

// What the screenshot reader might send back, so the screen after it can be looked at
const SCREENSHOT = {
  statementMonth: '2026-12',
  periodStart: '2026-12-26',
  periodEnd: '2026-12-29',
  transactions: [
    { date: '2026-12-29', description: 'UBER CANADA/UBEREATS', amount: 38.4, isPending: true, isCredit: false },
    { date: '2026-12-28', description: 'INDIGO 254 TORONTO ON', amount: 61.02, isPending: false, isCredit: false },
    { date: '2026-12-27', description: 'METRO 512 TORONTO ON', amount: 84.17, isPending: false, isCredit: false },
    { date: '2026-12-26', description: 'BEST BUY #921 REFUND', amount: 129.99, isPending: false, isCredit: true },
  ],
  skipped: [{ date: '2026-12-29', description: 'LOBLAWS #1032', amount: 81.96, reason: 'already recorded' }],
};

export function httpsCallable(_functions: unknown, name: string) {
  return async () => {
    if (name === 'extractScreenshot') {
      await new Promise((r) => setTimeout(r, 600));
      return { data: SCREENSHOT };
    }
    throw Object.assign(new Error(`${name} isn't available in the demo`), { code: 'functions/unavailable' });
  };
}
