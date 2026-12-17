import { describe, expect, it } from 'vitest';
import type { PlayerSetup, ThrowParams } from '@pinaction/core';
import { inlineReplayer, workerReplayer, type ReplayJob } from '../src/replayer';

const setups: PlayerSetup[] = [{ name: 'A', styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers: false }];
const t: ThrowParams = {
  hand: 'right',
  ballId: 'hybrid-benchmark',
  laydownBoard: 14,
  targetBoard: 9,
  speedMph: 17.5,
  revRpm: 360,
  axisRotationDeg: 45,
  axisTiltDeg: 14,
  launchErrorDeg: 0,
};
const job = (targetBoard: number): ReplayJob => ({ setups, patternId: 'house-40', records: [], lane: 7, throw: { ...t, targetBoard } });

describe('replayer', () => {
  it('worker threads give the same pins as the main thread, several at once', { timeout: 60_000 }, async () => {
    const pool = workerReplayer({ size: 2, workerUrl: new URL('../src/replayWorker.ts', import.meta.url), execArgv: ['--import', 'tsx'] });
    try {
      const targets = [6, 8, 9, 11];
      const fromWorkers = await Promise.all(targets.map((b) => pool.replay(job(b))));
      const inline = inlineReplayer();
      for (const [i, b] of targets.entries()) expect(fromWorkers[i]).toEqual(await inline.replay(job(b)));
    } finally {
      await pool.close();
    }
  });

  it('a job that fails is reported, and the pool keeps working', { timeout: 60_000 }, async () => {
    const pool = workerReplayer({ size: 1, workerUrl: new URL('../src/replayWorker.ts', import.meta.url), execArgv: ['--import', 'tsx'] });
    try {
      await expect(pool.replay({ ...job(9), setups: [] })).rejects.toThrow(/1 to 8 players/);
      expect((await pool.replay(job(9))).track.length).toBeGreaterThan(10);
    } finally {
      await pool.close();
    }
  });
});
