/**
 * The timing meter (a three-click swing meter).
 *
 *  1. Click to start the swing. The marker rises from 0 towards 1 (power).
 *  2. Click to set power. The marker turns round and falls back towards 0.
 *  3. Click as it crosses the release line at 0. Clicking early or late
 *     misses the target and costs some revs.
 *
 * If you don't click at the top, power is set to 1 automatically. If you
 * never click the release, it counts as the latest possible release.
 *
 * The meter is driven by explicit time (`update(dt)`) so it is fully
 * deterministic and testable.
 */
export type MeterPhase = 'idle' | 'power' | 'release' | 'done';

export interface MeterResult {
  power: number; // 0..1
  /** Release timing error: positive = early, negative = late, in meter units. */
  releaseError: number;
}

export interface MeterOptions {
  /** Seconds for the marker to rise from 0 to 1. */
  riseTime?: number;
  /** Seconds for the marker to fall from 1 to 0. */
  fallTime?: number;
}

/** How far past the release line the marker travels before the swing ends. */
export const METER_OVERRUN = 0.2;

export class TimingMeter {
  phase: MeterPhase = 'idle';
  position = 0;
  power = 0;
  releaseError = 0;
  private riseTime: number;
  private fallTime: number;

  constructor(opts: MeterOptions = {}) {
    this.riseTime = opts.riseTime ?? 1.1;
    this.fallTime = opts.fallTime ?? 1.0;
  }

  reset() {
    this.phase = 'idle';
    this.position = 0;
    this.power = 0;
    this.releaseError = 0;
  }

  /** A click/tap/keypress. Returns true when this click completed the swing. */
  click(): boolean {
    switch (this.phase) {
      case 'idle':
        this.phase = 'power';
        this.position = 0;
        return false;
      case 'power':
        this.setPower(this.position);
        return false;
      case 'release':
        this.finish(this.position);
        return true;
      case 'done':
        return false;
    }
  }

  private setPower(p: number) {
    this.power = Math.max(0.02, Math.min(1, p));
    this.position = this.power;
    this.phase = 'release';
  }

  private finish(pos: number) {
    this.releaseError = pos;
    this.phase = 'done';
  }

  /** Advances the marker. Returns true if the swing ended by itself (late release). */
  update(dt: number): boolean {
    if (this.phase === 'power') {
      this.position += dt / this.riseTime;
      if (this.position >= 1) this.setPower(1);
    } else if (this.phase === 'release') {
      this.position -= dt / this.fallTime;
      if (this.position <= -METER_OVERRUN) {
        this.position = -METER_OVERRUN;
        this.finish(-METER_OVERRUN);
        return true;
      }
    }
    return false;
  }

  result(): MeterResult | null {
    return this.phase === 'done' ? { power: this.power, releaseError: this.releaseError } : null;
  }
}

/** Fraction of a timing window that still counts as a perfect release. */
const PERFECT = 0.4;

export interface ReleaseQuality {
  /** Launch angle error in degrees (positive = outward). */
  launchErrorDeg: number;
  /** Fraction of revs kept (1 = all). */
  revFactor: number;
  rating: 'perfect' | 'good' | 'early' | 'late';
}

/**
 * Turns a release timing error into what happens to the ball. `accuracy`
 * comes from the bowler (1 = normal; higher is more forgiving).
 * Early releases leave the ball out (outward), late ones pull it in.
 */
export function releaseQuality(releaseError: number, accuracy: number): ReleaseQuality {
  // With the default 1 s fall time, one window is 80 ms of timing.
  const window = 0.08 * accuracy;
  const e = releaseError / window; // in windows
  const mag = Math.min(Math.abs(e), 4);
  // Inside the perfect zone the miss is tiny; beyond it grows steadily. The
  // worst release (4 windows) is ~1.3 degrees: about 15 boards at the pins,
  // a badly pulled or pushed shot but not automatically a gutter ball.
  const deg = mag <= PERFECT ? mag * 0.1 : PERFECT * 0.1 + (mag - PERFECT) * 0.35;
  const launchErrorDeg = Math.sign(e) * deg;
  const revFactor = 1 - Math.min(0.3, Math.max(0, mag - PERFECT) * 0.08);
  const rating = mag <= PERFECT ? 'perfect' : mag <= 1 ? 'good' : e > 0 ? 'early' : 'late';
  return { launchErrorDeg, revFactor, rating };
}

/** Power (0..1) to release speed for a bowler's comfortable range. */
export function powerToSpeed(power: number, range: [number, number]): number {
  return range[0] + Math.max(0, Math.min(1, power)) * (range[1] - range[0]);
}
