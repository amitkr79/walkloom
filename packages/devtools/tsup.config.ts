import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
      codegen: 'src/codegen/index.ts',
      panel: 'src/panel/entry.ts',
      inspector: 'src/panel/inspector-entry.ts',
      hook: 'src/hook.ts',
      builder: 'src/builder/index.ts',
      review: 'src/review/index.ts',
    },
    format: ['esm', 'cjs'],
    dts: true,
    sourcemap: true,
    clean: true,
    treeshake: true,
    // The inspector loads the builder with import(): without splitting esbuild
    // inlines it behind eager __esm initializers that no bundler can drop.
    splitting: true,
    minify: false,
    external: ['@walkloom/core', '@walkloom/ui'],
  },
  {
    entry: { 'builder.global': 'src/builder/global.ts' },
    format: ['iife'],
    globalName: 'WalkLoomBuilder',
    outExtension: () => ({ js: '.js' }),
    noExternal: [/.*/],
    minify: true,
    sourcemap: true,
    clean: false,
    dts: false,
    platform: 'browser',
    target: 'es2020',
  },
]);
