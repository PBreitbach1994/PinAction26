import { cpus } from 'node:os';
import { Worker } from 'node:worker_threads';
import { initPhysics, Match, replayNextBall, type LanePrep, type PlayerSetup, type ShotRecord, type ThrowParams } from '@pinaction/core';

/** Everything needed to replay the next ball of a game. Plain data (it crosses to a worker thread). */
export interface ReplayJob {
  setups: PlayerSetup[];
  patternId: string;
  /** The balls already saved, in order. */
  records: ShotRecord[];
  lane: number;
  /** Lanes `lane` and `lane + 1`, alternating each frame. */
  pair?: boolean;
  /** Wear on the lanes from before the game, and the others on the pair. */
  prep?: LanePrep | null;
  throw: ThrowParams;
}

/** Simulates a ball on the server. About 0.1 s of CPU each. */
export interface Replayer {
  replay(job: ReplayJob): Promise<ShotRecord>;
  close(): Promise<void>;
}

export async function runJob(job: ReplayJob): Promise<ShotRecord> {
  const R = await initPhysics();
  return replayNextBall(R, Match.restore(job.setups, job.patternId, job.records, { pair: job.pair, prep: job.prep }), job.lane, job.throw);
}

/** On the calling thread (tests, and a fallback). */
export function inlineReplayer(): Replayer {
  return { replay: runJob, close: async () => {} };
}

/**
 * A small pool of worker threads, so a replay never holds up other
 * requests (or live rooms) on the main thread. Jobs queue when all workers
 * are busy. A worker that crashes is replaced, and its job fails (the
 * request gets a 500 and the client retries).
 */
export function workerReplayer(opts: { size?: number; workerUrl: URL; execArgv?: string[] }): Replayer {
  const size = Math.max(1, Math.min(opts.size ?? cpus().length - 1, 4));
  type Task = { job: ReplayJob; resolve: (r: ShotRecord) => void; reject: (e: Error) => void };
  const queue: Task[] = [];
  const idle: Worker[] = [];
  const busy = new Map<Worker, Task>();
  let closed = false;

  const spawn = () => {
    const w = new Worker(opts.workerUrl, { execArgv: opts.execArgv });
    w.on('message', (msg: { record?: ShotRecord; error?: string }) => {
      const task = busy.get(w);
      busy.delete(w);
      if (task) {
        if (msg.record) task.resolve(msg.record);
        else task.reject(new Error(msg.error ?? 'replay failed'));
      }
      idle.push(w);
      pump();
    });
    w.on('error', (err) => {
      const task = busy.get(w);
      busy.delete(w);
      task?.reject(err);
    });
    w.on('exit', () => {
      busy.delete(w);
      const i = idle.indexOf(w);
      if (i >= 0) idle.splice(i, 1);
      if (!closed) {
        idle.push(spawn());
        pump();
      }
    });
    return w;
  };
  const pump = () => {
    while (idle.length && queue.length) {
      const w = idle.pop()!;
      const task = queue.shift()!;
      busy.set(w, task);
      w.postMessage(task.job);
    }
  };
  for (let i = 0; i < size; i++) idle.push(spawn());

  return {
    replay(job) {
      if (closed) return Promise.reject(new Error('replayer closed'));
      return new Promise((resolve, reject) => {
        queue.push({ job, resolve, reject });
        pump();
      });
    },
    async close() {
      closed = true;
      for (const t of queue.splice(0)) t.reject(new Error('replayer closed'));
      await Promise.all([...idle, ...busy.keys()].map((w) => w.terminate()));
    },
  };
}
