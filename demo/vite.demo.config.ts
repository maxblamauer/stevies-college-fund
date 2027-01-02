/**
 * `npm run demo`: the app on made-up data, with Firebase swapped for in-memory stand-ins.
 * For looking at screens without signing in to the real household. Not used by the real build.
 */
import { defineConfig, mergeConfig, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';
import base from '../vite.config.ts';

const here = (f: string) => fileURLToPath(new URL(f, import.meta.url));

/**
 * Keep the demo private: swap src/firebase.ts (the real project's config) for an in-memory stand-in, and
 * give the page a content security policy that lets it talk only to the dev server it came from (plus
 * Google Fonts for the typefaces). Even a call that slipped past the stand-ins couldn't reach Firebase.
 */
function privateDemo(): Plugin {
  const realFirebase = here('../src/firebase.ts');
  return {
    name: 'private-demo',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || !/(^|\/)firebase(\.ts)?$/.test(source) || source.startsWith('firebase')) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return resolved?.id === realFirebase ? here('./fakeFirebase.ts') : null;
    },
    load(id) {
      if (id === realFirebase) throw new Error('demo: src/firebase.ts must never load in the demo');
      return null;
    },
    transformIndexHtml() {
      const csp = [
        "default-src 'self'",
        // Vite's dev client runs a small inline script and talks to its own server over a websocket
        "script-src 'self' 'unsafe-inline'",
        "connect-src 'self' ws://localhost:* ws://127.0.0.1:*",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com",
        "img-src 'self' data: blob:",
        // The PDF reader runs in a worker it may start from a same-page blob; still nothing from elsewhere
        "worker-src 'self' blob:",
        "frame-src 'none'",
        "form-action 'none'",
      ].join('; ');
      return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' }];
    },
  };
}

export default defineConfig((env) => mergeConfig(
  typeof base === 'function' ? base(env) : base,
  {
    root: here('..'),
    plugins: [privateDemo()],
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
