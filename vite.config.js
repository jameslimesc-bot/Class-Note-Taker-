import { defineConfig } from 'vite';

// `base: './'` lets the built app run from any sub-path (e.g. GitHub Pages /Class-Note-Taker-/).
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  worker: { format: 'es' }, // the on-device speech worker uses ES modules
});
