import { defineConfig } from 'vite';

export default defineConfig({
  oxc: {
    jsx: { runtime: 'automatic', importSource: 'preact' },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 5500, // the physics engine (WebAssembly, inlined) is most of the bundle
  },
  // Forward /api to the game server (apps/server) in development and preview.
  server: { port: 5173, proxy: { '/api': { target: process.env.API_URL ?? 'http://localhost:3000', ws: true } } },
  preview: { proxy: { '/api': { target: process.env.API_URL ?? 'http://localhost:3000', ws: true } } },
});
