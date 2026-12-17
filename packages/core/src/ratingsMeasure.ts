import { BALLS } from './balls';
import { createOilGrid, getOilPattern } from './oil';
import { LaneSim, type Rapier } from './sim';
import type { ThrowParams } from './throw';

/**
 * Ball ratings are measured, not guessed: every ball is thrown through the
 * physics on the same reference shot and its hook, length and backend are
 * scaled 0-100 across all balls. scripts/ratings.ts writes the results to
 * ballRatings.ts; a test re-measures them so they never drift from the physics.
 */
export const REFERENCE_SHOT: Omit<ThrowParams, 'ballId'> = {
  hand: 'right',
  laydownBoard: 14,
  targetBoard: 10,
  speedMph: 17.5,
  revRpm: 360,
  axisRotationDeg: 45,
  axisTiltDeg: 14,
  launchErrorDeg: 0,
};
export const REFERENCE_PATTERN = 'house-40';

export interface RawMeasure {
  /** Boards of hook: where it reached the pins versus the straight line. */
  hookBoards: number;
  /** Breakpoint distance (ft). */
  lengthFt: number;
  /** Entry angle (degrees). */
  entryDeg: number;
}

export interface BallRating {
  hook: number;
  length: number;
  backend: number;
}

export function measureBall(R: Rapier, ballId: string): RawMeasure {
  const sim = new LaneSim(R, createOilGrid(getOilPattern(REFERENCE_PATTERN)));
  const a = sim.simulateToPins({ ...REFERENCE_SHOT, ballId });
  sim.world.free();
  // The straight line from laydown through the target (15 ft), extended to the pins (60 ft).
  const straightBoard = REFERENCE_SHOT.laydownBoard + (REFERENCE_SHOT.targetBoard - REFERENCE_SHOT.laydownBoard) * 4;
  return { hookBoards: a.boardAtPins - straightBoard, lengthFt: a.breakpointFt, entryDeg: a.entryAngleDeg };
}

/** Measures every ball and scales each quantity to 0-100 across them. */
export function measureAllRatings(R: Rapier): Record<string, BallRating> {
  const raw = BALLS.map((b) => ({ id: b.id, m: measureBall(R, b.id) }));
  const range = (f: (m: RawMeasure) => number) => {
    const vs = raw.map((r) => f(r.m));
    return [Math.min(...vs), Math.max(...vs)] as const;
  };
  const scale = (v: number, [lo, hi]: readonly [number, number]) => Math.round((100 * (v - lo)) / (hi - lo));
  const hook = range((m) => m.hookBoards);
  const length = range((m) => m.lengthFt);
  const backend = range((m) => m.entryDeg);
  return Object.fromEntries(
    raw.map((r) => [
      r.id,
      { hook: scale(r.m.hookBoards, hook), length: scale(r.m.lengthFt, length), backend: scale(r.m.entryDeg, backend) },
    ]),
  );
}
