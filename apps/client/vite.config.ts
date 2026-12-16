import { defineConfig } from 'vite';

export default defineConfig({
  oxc: {
    jsx: { runtime: 'automatic', importSource: 'preact' },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 5500, // the physics engine (WebAssembly, inlined) is most of the bundle
  },
  server: { port: 5173 },
});
