import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const require = createRequire(import.meta.url);

/**
 * Canonical, real on-disk paths for the run root and for React itself.
 *
 * On Windows the drive-letter case of the run root follows the launching shell
 * (`c:/...` from a POSIX shell, `C:/...` from pnpm/turbo), and Vite keys its
 * module graph by path. Two spellings load React twice: the renderer sets its
 * hook dispatcher on one copy while components read the other, and every hook
 * throws "Cannot read properties of null (reading 'useState')".
 *
 * `realpathSync.native` is what makes this deterministic - resolving the URL
 * alone just inherits whatever casing the config file happened to be loaded
 * with, which is how the first attempt at this fix fooled itself.
 */
const canonical = (p: string) => realpathSync.native(p);

const root = canonical(fileURLToPath(new URL('.', import.meta.url)));

// Exact matches: a bare string `find` is a prefix match in Vite, so `react`
// would also rewrite `react/jsx-dev-runtime` and break it.
const alias = [
  { find: /^react$/, replacement: canonical(require.resolve('react')) },
  { find: /^react-dom$/, replacement: canonical(require.resolve('react-dom')) },
  { find: /^react-dom\/client$/, replacement: canonical(require.resolve('react-dom/client')) },
  { find: /^react\/jsx-runtime$/, replacement: canonical(require.resolve('react/jsx-runtime')) },
  {
    find: /^react\/jsx-dev-runtime$/,
    replacement: canonical(require.resolve('react/jsx-dev-runtime')),
  },
];

export default defineConfig({
  root,
  resolve: {
    alias,
    dedupe: ['react', 'react-dom'],
  },
  test: {
    environment: 'happy-dom',
    globals: true,
    // @testing-library/react must travel through the same graph as our own
    // `react-dom` import (createPortal). Left externalised it would require
    // ReactDOM through Node while ours came from Vite: two renderers, and the
    // hook dispatcher belongs to only one of them.
    server: { deps: { inline: [/@testing-library\/react/] } },
  },
});
