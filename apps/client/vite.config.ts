import { defineConfig } from 'vite';
import { rapierWasm } from './build/rapierWasm.ts';
import { serviceWorker } from './build/serviceWorker.ts';

export default defineConfig({
  oxc: {
    jsx: { runtime: 'automatic', importSource: 'preact' },
  },
  plugins: [rapierWasm(), serviceWorker()],
  build: {
    target: 'es2022',
    // three.js and the physics engine's JavaScript side (the engine itself is a separate .wasm).
    chunkSizeWarningLimit: 1100,
  },
  worker: { format: 'es', plugins: () => [rapierWasm()] },
  // Forward /api to the game server (apps/server) in development and preview.
  server: { port: 5173, proxy: { '/api': { target: process.env.API_URL ?? 'http://localhost:3000', ws: true } } },
  preview: { proxy: { '/api': { target: process.env.API_URL ?? 'http://localhost:3000', ws: true } } },
});
