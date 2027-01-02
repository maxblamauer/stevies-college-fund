import { IS_DEMO, SHARING_OFF } from './demo';

/**
 * Why something is locked, in the words the lock's message uses. The demo runs without the server, so
 * anything that needs it (reading a statement or paystub, purchase alerts, email previews) is locked
 * there, along with cards and sharing.
 */
/** The style guide's pictures are taken from the demo with ?guide, so they show the screens as they really are */
const FOR_GUIDE = IS_DEMO && typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('guide');

export const DEMO_LOCK = IS_DEMO && !FOR_GUIDE ? {
  saving: 'The demo doesn’t save changes. Everything here is made up.',
  cards: 'Cards can’t be changed in the demo.',
  reading: 'Reading statements and paystubs is turned off in the demo.',
  alerts: 'Purchase alerts are turned off in the demo.',
  emails: 'Email previews are turned off in the demo.',
  sharing: SHARING_OFF,
} : null;

/** A user (lib/roles.ts) sees the household's settings but can't change them */
export const ROLE_LOCK = 'Your role can’t change household settings. Ask an admin.';
