/** Demo mode only: firebase/app and firebase/functions stand-ins. */
export const initializeApp = () => ({ name: 'demo' });
export const getFunctions = () => ({});

// What the screenshot reader might send back, so the screen after it can be looked at
const SCREENSHOT = {
  statementMonth: '2026-12',
  periodStart: '2026-12-26',
  periodEnd: '2026-12-29',
  transactions: [
    { date: '2026-12-29', description: 'SP * GYMSHARK', amount: 88.4, isPending: true, isCredit: false },
    { date: '2026-12-28', description: 'SP * DEATH WISH COFFEE', amount: 41.02, isPending: false, isCredit: false },
    { date: '2026-12-27', description: 'SP * KOTN', amount: 84.17, isPending: false, isCredit: false },
    { date: '2026-12-26', description: 'SP * ALLBIRDS REFUND', amount: 129.99, isPending: false, isCredit: true },
  ],
  skipped: [{ date: '2026-12-29', description: 'SP * OLIPOP', amount: 41.96, reason: 'already recorded' }],
};

const DEMO_CLAUDE = true;

export function httpsCallable(_functions: unknown, name: string) {
  return async () => {
    // The demo household may use everything (set claude to false to see the app without Claude)
    if (name === 'householdAccess') return { data: { canCreate: true, claude: DEMO_CLAUDE } };
    if (name === 'extractScreenshot') {
      await new Promise((r) => setTimeout(r, 600));
      return { data: SCREENSHOT };
    }
    throw Object.assign(new Error(`${name} isn't available in the demo`), { code: 'functions/unavailable' });
  };
}
