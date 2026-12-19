import { getBall } from './balls';
import { getStyle, physicalGame, SPREAD_CAP, type Release } from './bowler';
import { releaseQuality } from './meter';
import { ATTRIBUTE_MAX, ATTRIBUTE_MIN, releaseGrowth } from './career';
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
    // With a pair, `lane` is the first lane and the ball may be on the second.
    const c = laneConditions(lane ? lane + match.laneIndex() : 0);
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
 * comes from fixed formulas (throwFor in the client, physicalGame,
 * careerBowler, the meter), so the throw must use the bowler's hand, tilt
 * and rotation, a real ball, and speed, revs and release error inside what
 * those formulas can produce (for career bowlers, with the best possible
 * attributes). Returns a reason, or null.
 */
export function implausibleThrow(
  t: ThrowParams,
  player: { hand: string; styleId: string; release?: Release | null },
  opts: { career?: boolean } = {},
): string | null {
  const finite = [t.laydownBoard, t.targetBoard, t.speedMph, t.revRpm, t.axisRotationDeg, t.axisTiltDeg, t.launchErrorDeg];
  if (!finite.every(Number.isFinite)) return 'throw has a missing or invalid number';
  if (t.hand !== player.hand) return 'wrong hand';
  if (getBall(t.ballId).id !== t.ballId) return 'unknown ball';
  if (t.laydownBoard < 1 || t.laydownBoard > 39 || t.targetBoard < -5 || t.targetBoard > 45) return 'aim is off the lane';
  const l = throwLimits(player, opts);
  const eps = 1e-6;
  if (t.speedMph < l.speed[0] - eps || t.speedMph > l.speed[1] + eps)
    return `speed ${t.speedMph.toFixed(1)} mph is outside this bowler's range`;
  if (t.revRpm < l.revs[0] - eps || t.revRpm > l.revs[1] + eps) return `${t.revRpm.toFixed(0)} rpm is outside this bowler's range`;
  if (Math.abs(t.axisTiltDeg - l.axisTilt) > (l.tiltTolerance ?? 0) + eps) return "axis tilt does not match the bowler's release";
  if (Math.abs(t.axisRotationDeg - l.axisRotation) > (l.rotationTolerance ?? 0) + eps)
    return "axis rotation does not match the bowler's release";
  if (Math.abs(t.launchErrorDeg) > l.launchError + eps) return 'release error out of range';
  return null;
}

/**
 * The extremes the game's own formulas can produce for a bowler. With a
 * measured release, exactly that release (a mistimed shot loses up to 30% of
 * its revs). With a style, career attributes run from 20 to 99 (factor -0.6
 * .. +0.98). A miss is at most 4 timing windows.
 */
export function throwLimits(player: { styleId: string; release?: Release | null }, opts: { career?: boolean } = {}) {
  const g = physicalGame(player);
  const launchError = releaseQuality(1e9, 1).launchErrorDeg;
  if (player.release) {
    // A career bowler's Power and Revs grow from their release (careerBowler).
    const top = opts.career ? releaseGrowth(ATTRIBUTE_MAX) : 0;
    const bottom = opts.career ? Math.min(0, releaseGrowth(ATTRIBUTE_MIN)) : 0;
    // With a spread, a throw may vary by up to SPREAD_CAP standard deviations.
    const sp = player.release.spread;
    const w = (k: 'speedMph' | 'revRpm' | 'axisTiltDeg' | 'axisRotationDeg') => (sp ? SPREAD_CAP * sp[k] : 0);
    return {
      speed: [g.speedRange[0] - w('speedMph'), g.speedRange[1] + 2.5 * top + w('speedMph')] as [number, number],
      revs: [
        Math.max(0, Math.round(g.revRate * (1 + 0.25 * bottom)) - w('revRpm')) * 0.7,
        Math.round(g.revRate * (1 + 0.25 * top)) + w('revRpm'),
      ] as [number, number],
      axisTilt: g.axisTilt,
      axisRotation: g.axisRotationDeg,
      tiltTolerance: w('axisTiltDeg'),
      rotationTolerance: w('axisRotationDeg'),
      launchError,
    };
  }
  const s = getStyle(player.styleId);
  const f = (v: number) => (v - 50) / 50; // as in careerBowler
  const fMin = f(ATTRIBUTE_MIN);
  const fMax = f(ATTRIBUTE_MAX);
  return {
    speed: [s.speedRange[0], s.speedRange[1] + 2.5 * fMax] as [number, number],
    revs: [Math.round(s.revRate * (1 + 0.25 * fMin)) * 0.7, Math.round(s.revRate * (1 + 0.25 * fMax))] as [number, number],
    axisTilt: s.axisTilt,
    axisRotation: g.axisRotationDeg,
    launchError,
  };
}
