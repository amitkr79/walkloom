import { defineConfig } from 'tsup';

const external = [
  '@walkloom/core',
  '@walkloom/ai',
  '@walkloom/ai/localization',
  '@walkloom/ai/offline',
  '@walkloom/ai/build',
  '@walkloom/devtools/codegen',
  '@walkloom/ui',
];

export default defineConfig([
  {
    entry: ['src/index.ts'],
    format: ['esm', 'cjs'],
    dts: true,
    sourcemap: true,
    clean: true,
    treeshake: true,
    external,
  },
  {
    entry: ['src/cli.ts'],
    format: ['esm'],
    sourcemap: true,
    // Lets compile/generate (and @walkloom/ai) load lazily instead of on every command.
    splitting: true,
    banner: { js: '#!/usr/bin/env node' },
    external,
  },
]);
