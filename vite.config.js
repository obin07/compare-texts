import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// One page (app.html) serves the full tab, the side panel (?view=panel) and the plain web version.
export default defineConfig({
  plugins: [react()],
  base: './',
  publicDir: 'public',
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    target: ['chrome120', 'firefox128'],
    sourcemap: false,
    // Target browsers support modulepreload natively; the polyfill is the only fetch() in the bundle.
    modulePreload: { polyfill: false },
    rollupOptions: { input: { app: 'app.html' } },
  },
  worker: { format: 'es' },
});
