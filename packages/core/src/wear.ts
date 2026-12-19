import type { Coverstock } from './balls';
import { COVER_PHYSICS, type CoverPhysics } from './contact';

/**
 * Ball wear. Two things happen to a bowling ball as it is used:
 *  - its surface is smoothed by the lane (a sanded cover reads the lane
 *    later and later), undone by resurfacing;
 *  - its cover soaks up oil, losing friction until the ball "dies", undone
 *    (mostly) by de-oiling. Reactive covers soak up the most; plastic none.
 *
 * Tuning choices, not measured values: no study publishes these rates. They
 * were set so a ball loses its edge over a few dozen games, which matches
 * the usual advice to resurface every 60 or so games and de-oil more often.
 */
export const WEAR = {
  /** Grit the surface wears towards (a lane-shine finish). */
  shineGrit: 4000,
  /** Games for the surface to get ~63% of the way there. */
  smoothGames: 60,
  /** Dry friction lost by a fully soaked cover. */
  soakFriction: 0.15,
  /** Soak gained per game, per unit of the cover's absorption rate. */
  soakPerGame: 0.08,
};

/** The grit a surface is at after `games` games since it was resurfaced to `grit`. */
export function wornGrit(grit: number, games: number): number {
  if (grit >= WEAR.shineGrit) return grit;
  return Math.round(grit + (WEAR.shineGrit - grit) * (1 - Math.exp(-games / WEAR.smoothGames)));
}

/** Oil soak after one more game on a cover. */
export function soakAfterGame(soak: number, coverstock: Coverstock): number {
  const k = WEAR.soakPerGame * (COVER_PHYSICS[coverstock].absorbPerSecond / 0.3);
  return Math.round((1 - (1 - soak) * Math.exp(-k)) * 1000) / 1000;
}

/** De-oiling draws most of the oil back out. */
export function deoiled(soak: number): number {
  return Math.round(soak * 0.15 * 1000) / 1000;
}

/** A cover's friction with oil soaked into it. */
export function soakedCover(cover: CoverPhysics, soak: number): CoverPhysics {
  return soak > 0 ? { ...cover, muDry: cover.muDry * (1 - WEAR.soakFriction * Math.min(1, soak)) } : cover;
}
