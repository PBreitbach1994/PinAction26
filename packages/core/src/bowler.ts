/**
 * Bowler styles. These define the physical "stroke" a player has; career
 * mode will grow them over time.
 */
export interface BowlerStyle {
  id: string;
  name: string;
  description: string;
  /** Rev rate in rpm at a normal release. */
  revRate: number;
  /** Axis tilt in degrees (0 = rolls on a vertical track, higher = more spin like a top). */
  axisTilt: number;
  /** Comfortable speed range (mph) the power meter maps onto. */
  speedRange: [number, number];
  /** Width of the timing release window; larger is more forgiving. */
  accuracy: number;
  /**
   * A sensible starting line on a fresh house shot (from `npm run tune`):
   * laydown board, target board at the arrows and axis rotation.
   */
  defaultAim: Aim;
}

export interface Aim {
  laydownBoard: number;
  targetBoard: number;
  axisRotationDeg: number;
}

export const BOWLER_STYLES: BowlerStyle[] = [
  {
    id: 'straight',
    name: 'Straight Shooter',
    description: 'Low revs and lots of axis tilt. Easy to control; hardly hooks.',
    revRate: 180,
    axisTilt: 30,
    speedRange: [11, 19],
    accuracy: 1.2,
    defaultAim: { laydownBoard: 17, targetBoard: 16.5, axisRotationDeg: 15 },
  },
  {
    id: 'stroker',
    name: 'Stroker',
    description: 'Smooth and accurate with a gentle hook. Lives in the pocket.',
    revRate: 280,
    axisTilt: 18,
    speedRange: [13, 20],
    accuracy: 1.1,
    defaultAim: { laydownBoard: 12, targetBoard: 10, axisRotationDeg: 40 },
  },
  {
    id: 'tweener',
    name: 'Tweener',
    description: 'In between: medium revs and medium hook. The most common style.',
    revRate: 360,
    axisTilt: 14,
    speedRange: [14, 21],
    accuracy: 1.0,
    defaultAim: { laydownBoard: 14, targetBoard: 10.5, axisRotationDeg: 45 },
  },
  {
    id: 'cranker',
    name: 'Cranker',
    description: 'Big revs and a big hook. Powerful, but harder to keep under control.',
    revRate: 460,
    axisTilt: 11,
    speedRange: [15, 22],
    accuracy: 0.85,
    defaultAim: { laydownBoard: 18, targetBoard: 12.5, axisRotationDeg: 55 },
  },
  {
    id: 'two-handed',
    name: 'Two-Handed',
    description: 'No thumb in the ball and huge revs, with a very big hook.',
    revRate: 540,
    axisTilt: 8,
    speedRange: [15, 21],
    accuracy: 0.8,
    defaultAim: { laydownBoard: 24, targetBoard: 16, axisRotationDeg: 60 },
  },
];

export function getStyle(id: string): BowlerStyle {
  return BOWLER_STYLES.find((s) => s.id === id) ?? BOWLER_STYLES[2];
}

export type Hand = 'right' | 'left';

/**
 * A bowler's own release, as measured by a tracker or sensor (e.g. a Storm
 * Sensor or Kegel Specto): their usual release speed, rev rate, axis tilt
 * and axis rotation. These belong to the bowler, not to a shot: to hook more
 * or less you change balls (cover, surface, layout) or your line.
 */
export interface ReleaseNumbers {
  speedMph: number;
  revRpm: number;
  axisTiltDeg: number;
  axisRotationDeg: number;
}

export interface Release extends ReleaseNumbers {
  /**
   * How much each number varies from shot to shot (one standard deviation),
   * e.g. from a few sensor shots. Without it every throw is the same.
   */
  spread?: ReleaseNumbers | null;
}

/** The most spread a release may have (one standard deviation). */
export const SPREAD_LIMITS: Record<keyof ReleaseNumbers, number> = {
  speedMph: 3,
  revRpm: 100,
  axisTiltDeg: 10,
  axisRotationDeg: 30,
};

/** A shot varies by at most this many standard deviations (so the server can check it). */
export const SPREAD_CAP = 3;

/** What a human release can be (wider than anyone's). */
export const RELEASE_LIMITS: Record<keyof ReleaseNumbers, [number, number]> = {
  speedMph: [8, 25],
  revRpm: [50, 700],
  axisTiltDeg: [0, 45],
  axisRotationDeg: [0, 90],
};

/**
 * The physical game a player throws with: their measured release if they
 * entered one, otherwise their style's. The power meter covers a band of
 * speeds; a measured speed sits at 70% power (a normal shot), with room to
 * throw a little harder or softer.
 */
export function physicalGame(setup: { styleId: string; release?: Release | null }): {
  revRate: number;
  axisTilt: number;
  axisRotationDeg: number;
  speedRange: [number, number];
} {
  const s = getStyle(setup.styleId);
  const r = setup.release;
  if (!r) return { revRate: s.revRate, axisTilt: s.axisTilt, axisRotationDeg: s.defaultAim.axisRotationDeg, speedRange: s.speedRange };
  return {
    revRate: r.revRpm,
    axisTilt: r.axisTiltDeg,
    axisRotationDeg: r.axisRotationDeg,
    speedRange: [r.speedMph - 2.8, r.speedMph + 1.2],
  };
}

/** A release's problems, or null if it's within human limits. */
export function invalidRelease(r: Release): string | null {
  for (const [k, [lo, hi]] of Object.entries(RELEASE_LIMITS) as [keyof ReleaseNumbers, [number, number]][]) {
    const v = r[k];
    if (!Number.isFinite(v) || v < lo || v > hi) return `${k} must be between ${lo} and ${hi}`;
  }
  if (r.spread) {
    for (const [k, hi] of Object.entries(SPREAD_LIMITS) as [keyof ReleaseNumbers, number][]) {
      const v = r.spread[k];
      if (!Number.isFinite(v) || v < 0 || v > hi) return `spread of ${k} must be between 0 and ${hi}`;
    }
  }
  return null;
}

/**
 * A release from several measured shots: their average, and how much they
 * vary (sample standard deviation; needs at least two shots).
 */
export function releaseFromShots(shots: ReleaseNumbers[]): Release {
  if (!shots.length) throw new Error('No shots');
  const keys: (keyof ReleaseNumbers)[] = ['speedMph', 'revRpm', 'axisTiltDeg', 'axisRotationDeg'];
  const mean = (k: keyof ReleaseNumbers) => shots.reduce((s, x) => s + x[k], 0) / shots.length;
  const sd = (k: keyof ReleaseNumbers) => {
    if (shots.length < 2) return 0;
    const m = mean(k);
    return Math.sqrt(shots.reduce((s, x) => s + (x[k] - m) * (x[k] - m), 0) / (shots.length - 1));
  };
  const round = (v: number, d: number) => Number(v.toFixed(d));
  const decimals: Record<keyof ReleaseNumbers, number> = { speedMph: 2, revRpm: 0, axisTiltDeg: 0, axisRotationDeg: 0 };
  const out = Object.fromEntries(keys.map((k) => [k, round(mean(k), decimals[k])])) as unknown as ReleaseNumbers;
  const spread = Object.fromEntries(
    keys.map((k) => [k, Math.min(SPREAD_LIMITS[k], round(sd(k), decimals[k] + 1))]),
  ) as unknown as ReleaseNumbers;
  return shots.length >= 2 ? { ...out, spread } : out;
}

/**
 * One throw's variation from a release with a spread: each number moves by a
 * normally distributed amount, capped at SPREAD_CAP standard deviations.
 * `rand` returns uniform numbers in [0, 1).
 */
export function releaseVariation(spread: ReleaseNumbers, rand: () => number): ReleaseNumbers {
  const normal = () => {
    // Box-Muller.
    const u = Math.max(rand(), 1e-12);
    const v = rand();
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return Math.max(-SPREAD_CAP, Math.min(SPREAD_CAP, z));
  };
  return {
    speedMph: normal() * spread.speedMph,
    revRpm: normal() * spread.revRpm,
    axisTiltDeg: normal() * spread.axisTiltDeg,
    axisRotationDeg: normal() * spread.axisRotationDeg,
  };
}
