/**
 * `npm run demo`: the app on made-up data, with Firebase swapped for in-memory stand-ins.
 * For looking at screens without signing in to the real household. Not used by the real build.
 */
import { defineConfig, mergeConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import base from '../vite.config.ts';

const here = (f: string) => fileURLToPath(new URL(f, import.meta.url));

export default defineConfig((env) => mergeConfig(
  typeof base === 'function' ? base(env) : base,
  {
    root: here('..'),
    // The app checks this to turn sharing off (src/lib/demo.ts)
    define: { 'import.meta.env.VITE_DEMO': JSON.stringify('1') },
    // Polling: file-change events don't always reach a sandboxed dev server
    server: { open: false, port: 5174, watch: { usePolling: true, interval: 300 } },
    resolve: {
      alias: [
        { find: /^firebase\/firestore$/, replacement: here('./fakeFirestore.ts') },
        { find: /^firebase\/auth$/, replacement: here('./fakeAuth.ts') },
        { find: /^firebase\/app$/, replacement: here('./fakeApp.ts') },
        { find: /^firebase\/functions$/, replacement: here('./fakeApp.ts') },
      ],
    },
  },
));
