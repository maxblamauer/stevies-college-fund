import { useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';

/**
 * Whether this household may use Claude (config/access.claudeHouseholds, asked of the server once per
 * household). Features that need it (email previews and tests, paystubs, screenshots, purchase alerts,
 * card setup) are hidden or explained when it can't. The server refuses them anyway; this only keeps the
 * app from offering what won't work.
 */
let asked: { householdId: string; answer: Promise<boolean | null> } | null = null;

function askClaudeAccess(householdId: string): Promise<boolean | null> {
  if (!asked || asked.householdId !== householdId) {
    const answer = httpsCallable<void, { claude?: boolean }>(functions, 'householdAccess')()
      .then((r) => (typeof r.data.claude === 'boolean' ? r.data.claude : null))
      // Couldn't ask (offline, or the demo): offer everything, as before, and let the server decide
      .catch(() => null);
    asked = { householdId, answer };
  }
  return asked.answer;
}

/** True unless the server has said this household can't use Claude */
export function useClaudeAccess(householdId: string): boolean {
  const [answer, setAnswer] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (householdId) void askClaudeAccess(householdId).then((a) => { if (!cancelled) setAnswer(a); });
    return () => { cancelled = true; };
  }, [householdId]);
  return answer !== false;
}

/** What to tell someone when a feature needs Claude and their household doesn't have it */
export const CLAUDE_OFF = 'Needs Claude turned on for your household. Ask whoever runs the app.';
