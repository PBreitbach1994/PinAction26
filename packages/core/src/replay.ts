import { getBall } from './balls';
import { getStyle } from './bowler';
import { releaseQuality } from './meter';
import { ATTRIBUTE_MAX, ATTRIBUTE_MIN } from './career';
import { laneSurfaceForLane, LANE_SURFACES, type LaneSurface } from './contact';
import { cloneOilGrid } from './oil';
import { toShotRecord, type Match, type ShotRecord } from './session';
import { LaneSim, type Rapier } from './sim';
import { FLAT, topographyForLane, type LaneTopography } from './topography';
import type { ThrowParams } from './throw';

/** A lane's tilt, crown and surface from its number (0 = a flat synthetic practice lane). */
export function laneConditions(lane: number): { topography: LaneTopography; surface: LaneSurface } {
  return lane
    ? { topography: topographyForLane(lane), surface: laneSurfaceForLane(lane) }
    : { topography: FLAT, surface: LANE_SURFACES.synthetic };
}

/**
 * Server-side physics: replays the next ball of a match from the throw the
 * bowler made, and gives the pins it knocks down.
 *
 * This gives exactly the same result as the bowler's own device because:
 *  - each ball runs on a brand-new physics world (LaneSim.setPins rebuilds it),
 *    so nothing from earlier balls leaks in;
 *  - the state going into the ball (oil wear, where leftover pins stand) is
 *    rebuilt from the saved records, which the device uses too;
 *  - the physics engine is Rapier's cross-platform deterministic build, and
 *    our own ball model uses only exactly specified maths (dmath.ts).
 */
export function replayNextBall(R: Rapier, match: Match, lane: number, t: ThrowParams): ShotRecord {
  const sim = new LaneSim(R, cloneOilGrid(match.oil));
  try {
    const c = laneConditions(lane);
    sim.setTopography(c.topography);
    sim.setLaneSurface(c.surface);
    sim.setBumpers(match.currentPlayer.setup.bumpers);
    sim.setPins(match.placementsForNextBall());
    return toShotRecord(sim.simulateShot(t));
  } finally {
    sim.dispose();
  }
}

/**
 * Is this a throw the bowler could have made? The timing meter itself can't
 * be checked (a perfectly timed release is legitimate), but everything else
 * comes from fixed formulas (throwFor in the client, careerBowler, the
 * meter), so the throw must use the bowler's hand and style tilt, a real
 * ball, and speed, revs and release error inside what those formulas can
 * produce for the best possible career attributes. Returns a reason, or null.
 */
export function implausibleThrow(t: ThrowParams, player: { hand: string; styleId: string }): string | null {
  const finite = [t.laydownBoard, t.targetBoard, t.speedMph, t.revRpm, t.axisRotationDeg, t.axisTiltDeg, t.launchErrorDeg];
  if (!finite.every(Number.isFinite)) return 'throw has a missing or invalid number';
  if (t.hand !== player.hand) return 'wrong hand';
  if (getBall(t.ballId).id !== t.ballId) return 'unknown ball';
  if (t.laydownBoard < 1 || t.laydownBoard > 39 || t.targetBoard < -5 || t.targetBoard > 45) return 'aim is off the lane';
  const l = throwLimits(player.styleId);
  const eps = 1e-6;
  if (t.speedMph < l.speed[0] - eps || t.speedMph > l.speed[1] + eps)
    return `speed ${t.speedMph.toFixed(1)} mph is outside this style's range`;
  if (t.revRpm < l.revs[0] - eps || t.revRpm > l.revs[1] + eps) return `${t.revRpm.toFixed(0)} rpm is outside this style's range`;
  if (Math.abs(t.axisTiltDeg - l.axisTilt) > eps) return 'axis tilt does not match the style';
  if (t.axisRotationDeg < 0 || t.axisRotationDeg > 90) return 'axis rotation out of range';
  if (Math.abs(t.launchErrorDeg) > l.launchError + eps) return 'release error out of range';
  return null;
}

/**
 * The extremes the game's own formulas can produce for a style: career
 * attributes run from 20 to 99 (factor -0.6 .. +0.98), a mistimed release
 * cuts revs by up to 30% and misses by at most 4 timing windows.
 */
export function throwLimits(styleId: string) {
  const s = getStyle(styleId);
  const f = (v: number) => (v - 50) / 50; // as in careerBowler
  const fMin = f(ATTRIBUTE_MIN);
  const fMax = f(ATTRIBUTE_MAX);
  return {
    speed: [s.speedRange[0], s.speedRange[1] + 2.5 * fMax] as [number, number],
    revs: [Math.round(s.revRate * (1 + 0.25 * fMin)) * 0.7, Math.round(s.revRate * (1 + 0.25 * fMax))] as [number, number],
    axisTilt: s.axisTilt,
    // The meter caps a miss at 4 windows, whatever the timing.
    launchError: releaseQuality(1e9, 1).launchErrorDeg,
  };
}
