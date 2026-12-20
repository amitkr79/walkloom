import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'expo-av': 'src/adapters/expo-av.ts',
    'react-native-sound': 'src/adapters/react-native-sound.ts',
    'async-storage': 'src/adapters/async-storage.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  splitting: false,
  minify: false,
  external: ['react', 'react-native', '@walkloom/core'],
  esbuildOptions(options) {
    options.jsx = 'automatic';
  },
});
