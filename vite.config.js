import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// One page (app.html) serves the extension's full tab and its side panel (?view=panel).
// scripts/build.mjs sets the output folder for each browser.
export default defineConfig({
  plugins: [react()],
  base: './',
  publicDir: 'public',
  build: {
    target: ['chrome120', 'firefox128'],
    sourcemap: false,
    // Target browsers support modulepreload natively; the polyfill is the only fetch() in the bundle.
    modulePreload: { polyfill: false },
    rollupOptions: { input: { app: 'app.html' } },
  },
  worker: { format: 'es' },
});
