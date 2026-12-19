import type { BallSetup } from './balls';
import { findPocketLine } from './lines';
import { createOilGrid, getOilPattern } from './oil';
import { LaneSim, type Rapier, type ShotAnalysis } from './sim';
import type { ThrowParams } from './throw';

/**
 * The pro shop's test drive: the same bowler throws each ball from the same
 * spot on a fresh pattern, each on the line that takes it to the pocket (as
 * a bowler would), so the balls can be compared: where they break, how hard
 * they enter, how much they flare.
 */
export interface TestDriveBall {
  ballId: string;
  equipment?: BallSetup;
}

export interface TestDriveResult {
  ballId: string;
  /** Target at the arrows that takes this ball to the pocket (or the given target, if none does). */
  targetBoard: number;
  /** False when no target from this stance gets this ball to the pocket. */
  reachesPocket: boolean;
  analysis: ShotAnalysis;
  /** The ball's path on the lane, about every half foot. */
  path: { x: number; z: number }[];
}

export function testDrive(R: Rapier, opts: { patternId: string; throw: ThrowParams; balls: TestDriveBall[] }): TestDriveResult[] {
  return opts.balls.map((b) => {
    const sim = new LaneSim(R, createOilGrid(getOilPattern(opts.patternId)));
    try {
      const t: ThrowParams = { ...opts.throw, ballId: b.ballId, equipment: b.equipment };
      const line = findPocketLine(sim, t);
      const targetBoard = line?.targetBoard ?? opts.throw.targetBoard;
      sim.setPins([]);
      const analysis = sim.simulateToPins({ ...t, targetBoard });
      const full = sim.result().path;
      const step = Math.max(1, Math.floor(full.length / 140));
      const path = full.filter((_, i) => i % step === 0 || i === full.length - 1).map((p) => ({ x: p.x, z: p.z }));
      return { ballId: b.ballId, targetBoard, reachesPocket: !!line, analysis, path };
    } finally {
      sim.dispose();
    }
  });
}
