// Bundles the server (and the core package it uses) into one file for the container.
import { build } from 'esbuild';

// The server, and the worker thread that replays throws (replayer.ts).
await build({
  entryPoints: { server: 'src/main.ts', 'replay-worker': 'src/replayWorker.ts' },
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  // Some dependencies are CommonJS; give them a require() inside the ESM bundle.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'info',
});
