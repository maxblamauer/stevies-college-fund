/**
 * Demo mode only: stands in for src/firebase.ts, so the demo carries nothing of the real project (no
 * config, project name or function addresses). Everything it hands out is an in-memory stand-in.
 */
import { getAuth, GoogleAuthProvider, signOut } from 'firebase/auth';
import { initializeFirestore } from 'firebase/firestore';
import { getFunctions } from 'firebase/functions';

export const auth = getAuth();
export const googleProvider = new GoogleAuthProvider();
export const db = initializeFirestore();
export const functions = getFunctions();
/** Never used in the demo: making an alert script is turned off there */
export const alertEndpoint = 'https://example.invalid/ingestAlert';

export async function signOutAndForget(): Promise<void> {
  await signOut();
}

/** Nothing is stored on the device in the demo: starting over is a reload */
export async function forgetThisDevice(): Promise<void> {
  window.location.reload();
}
