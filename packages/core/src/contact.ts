import type { Coverstock } from './balls';
import { dexp, dpow } from './dmath';

/**
 * What happens at the contact patch: how lane oil, oil already on the ball,
 * the cover's roughness, its chemistry and the lane's surface combine into a
 * friction coefficient. These constants are the model's calibration knobs;
 * scripts/calibrate.ts fits them to measured shots.
 */

export interface CoverPhysics {
  label: string;
  /** Sliding friction on a dry lane. */
  muDry: number;
  /** How fast oil on the ball's surface soaks into the cover (fraction per second). */
  absorbPerSecond: number;
}

/**
 * Reactive resin is the grippiest and soaks up oil; urethane grips less and
 * absorbs little; polyester (plastic) barely grips and absorbs nothing.
 */
export const COVER_PHYSICS: Record<Coverstock, CoverPhysics> = {
  plastic: { label: 'Plastic (polyester)', muDry: 0.085, absorbPerSecond: 0 },
  urethane: { label: 'Urethane', muDry: 0.14, absorbPerSecond: 0.05 },
  'pearl-reactive': { label: 'Pearl reactive', muDry: 0.21, absorbPerSecond: 0.25 },
  'hybrid-reactive': { label: 'Hybrid reactive', muDry: 0.225, absorbPerSecond: 0.3 },
  'solid-reactive': { label: 'Solid reactive', muDry: 0.235, absorbPerSecond: 0.35 },
};

export type LaneSurfaceId = 'synthetic' | 'wood';

export interface LaneSurface {
  id: LaneSurfaceId;
  name: string;
  description: string;
  /** Dry friction relative to synthetic. */
  dryFactor: number;
  /** How much of the applied oil sits on top (wood soaks some in). */
  oilHold: number;
}

export const LANE_SURFACES: Record<LaneSurfaceId, LaneSurface> = {
  synthetic: {
    id: 'synthetic',
    name: 'Synthetic',
    description: 'Modern synthetic panels: consistent, the oil stays where it was put.',
    dryFactor: 1,
    oilHold: 1,
  },
  wood: {
    id: 'wood',
    name: 'Wood',
    description: 'Classic wood lanes: more friction and the wood drinks some oil, so balls read earlier.',
    dryFactor: 1.08,
    oilHold: 0.85,
  },
};

/** Lanes 1-12 are synthetic, 13-24 wood (a typical older centre that resurfaced half its lanes). */
export function laneSurfaceForLane(lane: number): LaneSurface {
  return lane >= 13 ? LANE_SURFACES.wood : LANE_SURFACES.synthetic;
}

export const CONTACT = {
  /** Friction through a full oil film (hydroplaning). */
  muOil: 0.012,
  /**
   * Film-to-roughness scale: oil units per unit of lambda for a 2000-grit
   * cover. Lambda = film / roughness; lubrication = 1 - exp(-lambda).
   * Chosen (npm run tune, sweep in docs/PHYSICS.md) so that ball surface
   * matters more than coverstock, which matters more than the core, as the
   * USBC ball motion study found, with realistic house-shot lines.
   */
  filmScale: 0.2,
  /** Share of the oil already on the ball that adds to the film at the contact patch. */
  ballFilmWeight: 0.6,
  /** Fraction of the difference between lane and ball oil exchanged per contact step. */
  transferPerStep: 0.06,
  /** Rolling resistance coefficient. */
  rollingResistance: 0.006,
};

/**
 * Cover roughness relative to a 2000-grit finish: sanded covers (low grit)
 * have taller peaks, polished covers are smoother.
 */
export function roughness(grit: number): number {
  const g = Math.min(6000, Math.max(300, grit));
  return dpow(2000 / g, 0.6);
}

/**
 * How much of the contact is lubricated, from the film-to-roughness ratio
 * (the tribologist's lambda): below ~1 the cover's peaks touch the lane
 * (boundary friction), above ~3 the cover rides the oil (hydroplaning).
 */
export function lubrication(film: number, grit: number): number {
  if (film <= 0) return 0;
  const lambda = film / (CONTACT.filmScale * roughness(grit));
  return 1 - dexp(-lambda);
}

/** Friction coefficient at the contact patch. */
export function contactFriction(opts: {
  laneOil: number;
  ballOil: number;
  cover: CoverPhysics;
  grit: number;
  surface: LaneSurface;
}): number {
  const film = opts.laneOil * opts.surface.oilHold + CONTACT.ballFilmWeight * opts.ballOil;
  const c = lubrication(film, opts.grit);
  return opts.cover.muDry * opts.surface.dryFactor * (1 - c) + CONTACT.muOil * c;
}
