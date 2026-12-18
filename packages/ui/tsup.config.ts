import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
      packs: 'src/packs/index.ts',
      motion: 'src/motion/index.ts',
      shapes: 'src/shapes/index.ts',
      cursor: 'src/cursor/index.ts',
      miniplayer: 'src/miniplayer/index.ts',
      voice: 'src/voice/index.ts',
      assistant: 'src/assistant/index.ts',
      hints: 'src/hints/index.ts',
      'form-guide': 'src/form-guide/index.ts',
      'checklist-themes': 'src/checklist-themes/index.ts',
    },
    format: ['esm', 'cjs'],
    dts: true,
    sourcemap: true,
    // dist is wiped once by the build script: two parallel configs must not race on it.
    clean: false,
    treeshake: true,
    splitting: true,
    minify: false,
    external: ['@walkloom/core'],
  },
  {
    // window.WalkLoom for script tags and page-injecting tools (see src/global.ts).
    entry: { 'walkloom.global': 'src/global.ts' },
    format: ['iife'],
    globalName: 'WalkLoom',
    outExtension: () => ({ js: '.js' }),
    noExternal: [/.*/],
    minify: true,
    sourcemap: true,
    clean: false,
    dts: false,
    platform: 'browser',
    target: 'es2020',
  },
  {
    // CDN: the same API as ES modules for `<script type="module">`, with core
    // and Floating UI bundled in. Code is split, so a page downloads only
    // what it uses: each pack is its own chunk, fetched when first named.
    entry: {
      index: 'src/cdn.ts',
      packs: 'src/packs/index.ts',
      motion: 'src/motion/index.ts',
      shapes: 'src/shapes/index.ts',
      cursor: 'src/cursor/index.ts',
      miniplayer: 'src/miniplayer/index.ts',
      voice: 'src/voice/index.ts',
      assistant: 'src/assistant/index.ts',
      hints: 'src/hints/index.ts',
      'form-guide': 'src/form-guide/index.ts',
      'checklist-themes': 'src/checklist-themes/index.ts',
    },
    outDir: 'dist/cdn',
    format: ['esm'],
    noExternal: [/.*/],
    splitting: true,
    minify: true,
    sourcemap: true,
    clean: false,
    dts: false,
    platform: 'browser',
    target: 'es2020',
  },
]);
