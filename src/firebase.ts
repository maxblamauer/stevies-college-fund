import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';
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
export const functions = getFunctions(app);
