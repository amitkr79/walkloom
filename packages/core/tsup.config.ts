import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    multipage: 'src/multipage/index.ts',
    triggers: 'src/triggers/index.ts',
    i18n: 'src/i18n/index.ts',
    ssr: 'src/ssr/index.ts',
    a11y: 'src/a11y/index.ts',
    content: 'src/content/index.ts',
    privacy: 'src/privacy/index.ts',
    lazy: 'src/lazy/index.ts',
    lite: 'src/lite/index.ts',
    headless: 'src/headless.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  splitting: true,
  minify: false,
  target: 'es2022',
  external: ['@floating-ui/dom'],
});
