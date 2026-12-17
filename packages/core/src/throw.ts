import { ARROWS_DISTANCE, boardToX, mirrorBoard } from './lane';
import type { Hand } from './bowler';
import type { BallSetup } from './balls';
import { DEG, IN, LB, MPH, RPM } from './units';
import { dcos, dhypot, dsin } from './dmath';

/**
 * Everything needed to reproduce a delivery. Throws are plain data, so the
 * same throw can be replayed on the server to verify a tournament score.
 */
export interface ThrowParams {
  hand: Hand;
  ballId: string;
  /** Board the ball is laid down on at the foul line (counted from the bowler's hand side). */
  laydownBoard: number;
  /** Board the ball crosses at the arrows (15 ft). */
  targetBoard: number;
  speedMph: number;
  revRpm: number;
  /** 0 = pure forward roll (straight), 90 = full side roll (maximum hook). */
  axisRotationDeg: number;
  axisTiltDeg: number;
  /** Launch-angle error from a mistimed release, in degrees. Positive = misses outward (towards the hand side gutter). */
  launchErrorDeg: number;
  /** How this particular ball is drilled and surfaced (defaults: benchmark layout, factory finish). */
  equipment?: BallSetup;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const BALL_RADIUS = 4.25 * IN; // 8.5 in diameter

export function ballMass(weightLb: number) {
  return weightLb * LB;
}

/** Absolute x of a board for a given hand. */
export function handBoardToX(board: number, hand: Hand): number {
  return boardToX(hand === 'right' ? board : mirrorBoard(board));
}

/** Initial position, velocity and spin of the ball for a throw. */
export function releaseState(t: ThrowParams): { position: Vec3; linvel: Vec3; angvel: Vec3 } {
  const x0 = handBoardToX(t.laydownBoard, t.hand);
  const xt = handBoardToX(t.targetBoard, t.hand);
  // Direction from the laydown point through the target.
  let dx = xt - x0;
  let dz = -ARROWS_DISTANCE;
  const len = dhypot(dx, dz);
  dx /= len;
  dz /= len;
  // Release error rotates the launch direction. Outward = towards the hand
  // side (+x for a right-hander).
  const outward = t.hand === 'right' ? 1 : -1;
  const err = t.launchErrorDeg * DEG * outward;
  // Rotating (dx, dz) about +y by angle a: x' = x cos a + z sin a, z' = -x sin a + z cos a.
  // We want a positive error to move +x, i.e. rotate so dx increases.
  const ca = dcos(-err);
  const sa = dsin(-err);
  const rdx = dx * ca + dz * sa;
  const rdz = -dx * sa + dz * ca;
  dx = rdx;
  dz = rdz;

  const speed = t.speedMph * MPH;
  const linvel = { x: dx * speed, y: 0, z: dz * speed };

  // Spin axis. The forward-roll axis is up x direction = (dz, 0, -dx): with
  // that spin the bottom of the ball moves backwards, as when rolling.
  const fwd = { x: dz, y: 0, z: -dx };
  // Side roll axis points back towards the bowler for a right-hander, which
  // makes the ball hook left. Mirrored for a left-hander.
  const sideSign = t.hand === 'right' ? -1 : 1;
  const side = { x: dx * sideSign, y: 0, z: dz * sideSign };
  const rot = t.axisRotationDeg * DEG;
  const tilt = t.axisTiltDeg * DEG;
  const h = {
    x: dcos(rot) * fwd.x + dsin(rot) * side.x,
    z: dcos(rot) * fwd.z + dsin(rot) * side.z,
  };
  const w = t.revRpm * RPM;
  // Axis tilt raises the PAP (the axis end on the bowler's hand side). For a
  // right-hander the spin vector points left, away from the PAP, so its
  // vertical part is negative; a left-hander's is the mirror image (spin is
  // a pseudovector, so the mirror flips its vertical part).
  const tiltSign = t.hand === 'right' ? -1 : 1;
  const angvel = { x: w * dcos(tilt) * h.x, y: tiltSign * w * dsin(tilt), z: w * dcos(tilt) * h.z };

  return { position: { x: x0, y: BALL_RADIUS, z: -0.05 }, linvel, angvel };
}
