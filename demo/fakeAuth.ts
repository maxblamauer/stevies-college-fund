/** Demo mode only: someone already signed in, so the app opens straight onto the demo household. */
import avatar from './avatar.svg';
type Listener = (user: DemoUser | null) => void;
interface DemoUser { uid: string; displayName: string; email: string; emailVerified: boolean; photoURL: string | null; delete(): Promise<void> }

const user: DemoUser = {
  uid: 'demo-user',
  displayName: 'Alex Morgan',
  email: 'alex@example.com',
  emailVerified: true,
  // A drawn picture in place of a Google photo (a real account shows its own)
  photoURL: avatar,
  delete: async () => undefined,
};
let current: DemoUser | null = user;
const listeners = new Set<Listener>();

export type User = DemoUser;
export const auth = { get currentUser() { return current; } };
export const getAuth = () => auth;
export class GoogleAuthProvider { setCustomParameters() { /* demo */ } }
export function onAuthStateChanged(_auth: unknown, cb: Listener) {
  listeners.add(cb);
  setTimeout(() => cb(current), 0);
  return () => { listeners.delete(cb); };
}
export async function signInWithPopup() { current = user; listeners.forEach((l) => l(current)); return { user }; }
export async function signOut() { current = null; listeners.forEach((l) => l(null)); }
