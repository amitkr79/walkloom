import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  splitting: false,
  minify: false,
  external: ['react', 'react-dom', '@walkloom/core', '@walkloom/ui'],
  esbuildOptions(options) {
    options.jsx = 'automatic';
  },
  banner: { js: '"use client";' },
});
