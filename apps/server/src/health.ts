import { cpus, freemem, loadavg, totalmem } from 'node:os';
import type { Pool } from './db';
import type { Replayer } from './replayer';

/**
 * How the server is doing, for the Admin screen: load and memory on the
 * machine, how quickly the database answers, how long the physics check of a
 * ball takes, and the slowest API calls recently. Times are kept for the last
 * few hundred calls of each kind, in memory only.
 */
const KEEP = 300;

class Timings {
  private byKey = new Map<string, number[]>();
  add(key: string, ms: number) {
    const list = this.byKey.get(key) ?? [];
    list.push(ms);
    if (list.length > KEEP) list.shift();
    this.byKey.set(key, list);
  }
  summary() {
    return [...this.byKey.entries()].map(([key, list]) => ({ key, ...stats(list) }));
  }
  get(key: string) {
    return stats(this.byKey.get(key) ?? []);
  }
}

function stats(list: number[]) {
  const s = [...list].sort((a, b) => a - b);
  const at = (q: number) => (s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]) : null);
  return { count: s.length, p50: at(0.5), p95: at(0.95), max: s.length ? Math.round(s[s.length - 1]) : null };
}

export class Health {
  readonly requests = new Timings();
  readonly replays = new Timings();
  private started = Date.now();

  /** Wraps a replayer so each ball's physics check is timed. */
  timed(r: Replayer): Replayer {
    return {
      replay: async (job) => {
        const t0 = performance.now();
        try {
          return await r.replay(job);
        } finally {
          this.replays.add('replay', performance.now() - t0);
        }
      },
      close: () => r.close(),
    };
  }

  async report(pool: Pool) {
    const t0 = performance.now();
    await pool.query('select 1');
    const dbPingMs = Math.round((performance.now() - t0) * 10) / 10;
    // A small write, as a ball save does: shows how quickly the disk commits.
    const t1 = performance.now();
    await pool.query(`insert into app_keys (name, value) values ('health-probe', to_jsonb(now()::text))
                      on conflict (name) do update set value = excluded.value`);
    const dbWriteMs = Math.round((performance.now() - t1) * 10) / 10;
    const mem = process.memoryUsage();
    return {
      uptimeMin: Math.round((Date.now() - this.started) / 60_000),
      cpus: cpus().length,
      load: loadavg().map((l) => Math.round(l * 100) / 100),
      memory: {
        serverMb: Math.round(mem.rss / 1e6),
        machineFreeMb: Math.round(freemem() / 1e6),
        machineTotalMb: Math.round(totalmem() / 1e6),
      },
      dbPingMs,
      dbWriteMs,
      ballCheck: this.replays.get('replay'),
      slowest: this.requests
        .summary()
        .filter((r) => r.count > 0)
        .sort((a, b) => (b.p95 ?? 0) - (a.p95 ?? 0))
        .slice(0, 12),
    };
  }
}
