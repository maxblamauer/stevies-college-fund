import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signOut } from 'firebase/auth';
import { clearIndexedDbPersistence, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, terminate } from 'firebase/firestore';
import { getFunctions } from 'firebase/functions';

const firebaseConfig = {
  apiKey: "AIzaSyDLuHadKG1RLVwjt8YYcEN6_aEOHoK6m8E",
  authDomain: "spending-tracker-f1ea5.firebaseapp.com",
  projectId: "spending-tracker-f1ea5",
  storageBucket: "spending-tracker-f1ea5.firebasestorage.app",
  messagingSenderId: "473469146048",
  appId: "1:473469146048:web:14df2de4b00796ba32ee25",
  measurementId: "G-6LRX5MV8PL"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
// Keep a copy of the household's data on this device, so the app opens with the last data straight
// away and still has it when Safari drops the connection after sleep. Falls back to memory if the
// browser can't store it (private browsing).
// Safari (including every browser on iPhone) often stalls Firestore's streaming connection, which Chrome
// handles fine. Plain long polling is slower to set up but reliable there.
const isSafari = typeof navigator !== 'undefined'
  && /^((?!chrome|chromium|crios|android|edg|fxios|firefox).)*safari/i.test(navigator.userAgent);

export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  ...(isSafari ? { experimentalForceLongPolling: true } : {}),
});
/** Where the Cloud Functions run: Toronto, next to the database, so statements and paystubs are handled in
 * Canada. Must match REGION in functions/src/index.ts. */
const FUNCTIONS_REGION = 'northamerica-northeast2';
export const functions = getFunctions(app, FUNCTIONS_REGION);
/** Where the Gmail script sends BMO alerts (functions/src/index.ts › ingestAlert). Here, not in Cards, so the
 * demo's stand-in for this file (demo/fakeFirebase.ts) carries no address of the real project. */
export const alertEndpoint = `https://${FUNCTIONS_REGION}-${firebaseConfig.projectId}.cloudfunctions.net/ingestAlert`;

/**
 * Sign out, and erase this device's copy of the household's data (statements, income, paystubs), so
 * nothing stays on a shared or borrowed computer. Then reload: the cache can't be used once erased.
 * If another tab of the app is open, the copy can't be erased until it closes; signing out still works.
 */
export async function signOutAndForget(): Promise<void> {
  await signOut(auth);
  await forgetThisDevice();
}

/** Erase this device's copy of the household's data, then reload. For after signing out or deleting the account. */
export async function forgetThisDevice(): Promise<void> {
  try {
    await terminate(db);
    await clearIndexedDbPersistence(db);
  } catch (err) {
    console.warn('This device’s copy of the data could not be erased (is the app open in another tab?)', err);
  }
  window.location.reload();
}
