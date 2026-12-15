import { defineConfig } from 'tsup';

// Every extension context loads one self-contained script: no module loader,
// no remote code (MV3 forbids it), nothing shared at runtime.
export default defineConfig({
  entry: {
    hook: 'src/hook.ts',
    agent: 'src/agent.ts',
    content: 'src/content.ts',
    background: 'src/background.ts',
    devtools: 'src/devtools.ts',
    panel: 'src/panel.ts',
  },
  format: ['iife'],
  outExtension: () => ({ js: '.js' }),
  noExternal: [/.*/],
  platform: 'browser',
  target: 'chrome110',
  minify: true,
  sourcemap: false,
  clean: true,
  outDir: 'dist',
  onSuccess: 'node scripts/copy-static.mjs',
});
