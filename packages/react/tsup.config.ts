import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  // No rollup treeshake pass: it strips the 'use client' banner (esbuild already
  // tree-shakes this single-entry build), which Next.js App Router needs.
  splitting: false,
  minify: false,
  external: ['react', 'react-dom', '@walkloom/core', '@walkloom/ui'],
  esbuildOptions(options) {
    options.jsx = 'automatic';
  },
  banner: { js: '"use client";' },
});
