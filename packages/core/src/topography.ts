import { FOUL_TO_HEADPIN, LANE_WIDTH } from './lane';
import { IN } from './units';

/**
 * Lane topography: real lanes are never perfectly flat. USBC allows up to
 * 0.040 in of tilt across the lane and a little crown or depression. Tiny
 * slopes, but a ball is on the lane for over two seconds, enough to move it
 * a board or two.
 *
 * Positive tilt means the right edge is higher, so the ball drifts left.
 * Positive crown means the middle is higher, so the ball drifts outwards.
 */
export interface LaneTopography {
  /** Tilt across the lane at the foul line, inches (right edge minus left edge). */
  tiltFrontIn: number;
  /** Tilt across the lane at the pins. */
  tiltBackIn: number;
  /** Height of the middle above the edges, inches. */
  crownIn: number;
}

export const FLAT: LaneTopography = { tiltFrontIn: 0, tiltBackIn: 0, crownIn: 0 };

/** Slope across the lane (dh/dx) under a point. */
export function slopeAt(topo: LaneTopography, x: number, z: number): number {
  const t = Math.min(1, Math.max(0, -z / FOUL_TO_HEADPIN));
  const tilt = (topo.tiltFrontIn * (1 - t) + topo.tiltBackIn * t) * IN;
  const crown = topo.crownIn * IN;
  // h(x) = tilt * x / W + crown * (1 - (2x / W)^2)
  return tilt / LANE_WIDTH - (8 * crown * x) / (LANE_WIDTH * LANE_WIDTH);
}

/** Every lane in the centre has its own (fixed) character. Lane numbers from 1. */
export function topographyForLane(lane: number): LaneTopography {
  // Small deterministic hash so a lane always plays the same.
  let h = (lane * 2654435761) >>> 0;
  const next = () => {
    h = (h ^ (h << 13)) >>> 0;
    h = (h ^ (h >>> 17)) >>> 0;
    h = (h ^ (h << 5)) >>> 0;
    return h / 4294967296 - 0.5; // -0.5 .. 0.5
  };
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  return { tiltFrontIn: r3(next() * 0.05), tiltBackIn: r3(next() * 0.06), crownIn: r3(next() * 0.03) };
}

/** A short description for the lane screen. */
export function describeTopography(t: LaneTopography): string {
  const tilt = (t.tiltFrontIn + t.tiltBackIn) / 2;
  const parts: string[] = [];
  if (Math.abs(tilt) >= 0.008) parts.push(`${Math.abs(tilt) >= 0.018 ? 'tilts' : 'tilts slightly'} ${tilt > 0 ? 'left' : 'right'}`);
  if (Math.abs(t.tiltBackIn - t.tiltFrontIn) >= 0.02) parts.push('changes near the pins');
  if (t.crownIn >= 0.008) parts.push('crowned in the middle');
  if (t.crownIn <= -0.008) parts.push('dished in the middle');
  return parts.length ? `This lane ${parts.join(', ')}.` : 'This lane is very flat.';
}
