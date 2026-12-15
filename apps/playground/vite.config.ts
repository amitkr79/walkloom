import { defineConfig } from 'vite';

// Matches the SDK's documented browser support (Chrome/Edge 90+, Firefox 90+, Safari 15+).
export default defineConfig({
  build: { target: ['chrome90', 'edge90', 'firefox90', 'safari15'] },
});
