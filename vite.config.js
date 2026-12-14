import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The web page lives in web/ and builds into dist/, which the hub serves.
// "npm run dev:web" serves it with hot reload and sends /api calls to a hub running on port 8080.
export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: { proxy: { '/api': 'http://localhost:8080' } },
});
