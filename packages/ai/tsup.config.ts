import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    offline: 'src/offline/index.ts',
    localization: 'src/localization/index.ts',
    build: 'src/build/index.ts',
    worker: 'src/worker.ts',
    rescue: 'src/rescue/index.ts',
    assistant: 'src/assistant/index.ts',
    webmcp: 'src/webmcp/index.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  splitting: true,
  minify: false,
  external: [
    '@walkloom/core',
    '@walkloom/core/multipage',
    '@walkloom/core/i18n',
    '@anthropic-ai/sdk',
    '@google/genai',
    'openai',
    '@huggingface/transformers',
  ],
});
