import { defineConfig } from 'vite';

const API_PORT = Number(process.env.PORT ?? 8787);

export default defineConfig({
  // No React plugin needed: esbuild compiles TSX with the automatic runtime.
  esbuild: { jsx: 'automatic' },
  // Vite stamps this placeholder on every <script>/<style>/<link> it emits and adds
  // <meta property="csp-nonce">. server/static.ts swaps it for a fresh nonce per request.
  html: { cspNonce: '__CSP_NONCE__' },
  build: { target: ['chrome90', 'edge90', 'firefox90', 'safari15'], sourcemap: true },
  server: { proxy: { '/api': `http://127.0.0.1:${API_PORT}` } },
});
