import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';

/**
 * Writes the service worker (sw/sw.js) into the build with this release's
 * file list (everything in the output folder) and a version made from it.
 * A new release therefore always changes sw.js, so browsers install it and
 * drop the old release's cache. In development it is served with nothing to
 * precache (notifications still work).
 */
const TEMPLATE = new URL('../sw/sw.js', import.meta.url);

function render(files: string[]): string {
  const version = createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 12);
  return readFileSync(TEMPLATE, 'utf8').replace("'__VERSION__'", JSON.stringify(version)).replace('__PRECACHE__', JSON.stringify(files));
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(p);
    }
  };
  walk(dir);
  return out;
}

export function serviceWorker(): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'pinaction:service-worker',
    configResolved(c) {
      config = c;
    },
    configureServer(server) {
      server.middlewares.use('/sw.js', (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript');
        res.end(render([]));
      });
    },
    closeBundle() {
      if (config.command !== 'build' || config.build.ssr) return;
      const out = config.build.outDir;
      const files = listFiles(out)
        .map((f) => '/' + relative(out, f).split(sep).join('/'))
        // Not the worker itself, source maps, or the plain page (cached as "/").
        .filter((f) => f !== '/sw.js' && !f.endsWith('.map') && f !== '/index.html')
        .sort();
      writeFileSync(join(out, 'sw.js'), render(['/', ...files]));
    },
  };
}
