/**
 * Bowling ball definitions.
 *
 * Specs that matter to the physics:
 *  - RG (radius of gyration, inches): how the mass is spread. Low RG revs up
 *    sooner and hooks earlier; high RG skids further before it hooks.
 *  - Differential: how lopsided the core is. More differential means more
 *    track flare, which keeps fresh cover in contact with the lane and gives
 *    more hook.
 *  - Coverstock: what the shell is made of. Plastic barely grips; urethane
 *    grips smoothly; reactive resin grips the dry back end hard.
 *  - Surface (grit): a sanded (low grit) surface reads the lane early, a
 *    polished (high grit) surface skids further and snaps harder.
 *
 * Phase 1 ships "house" balls. The catalogue of real, current market balls
 * arrives with the pro shop in Phase 3.
 */
export type Coverstock = 'plastic' | 'urethane' | 'pearl-reactive' | 'hybrid-reactive' | 'solid-reactive';

export interface BallSpec {
  id: string;
  brand: string;
  name: string;
  coverstock: Coverstock;
  /** Surface finish, e.g. 500 (sanded) .. 5000 (polished). */
  grit: number;
  rg: number;
  differential: number;
  weightLb: number;
  colors: [string, string, string];
  description: string;
}

/**
 * How the coverstock grips: `dry` scales friction on the dry back end, `oil`
 * scales friction in the oil (aggressive covers read the oil earlier).
 */
export const COVERSTOCK_GRIP: Record<Coverstock, { dry: number; oil: number; label: string }> = {
  plastic: { dry: 0.42, oil: 0.75, label: 'Plastic (polyester)' },
  urethane: { dry: 0.72, oil: 1.05, label: 'Urethane' },
  'pearl-reactive': { dry: 1.05, oil: 0.9, label: 'Pearl reactive' },
  'hybrid-reactive': { dry: 1.12, oil: 1.05, label: 'Hybrid reactive' },
  'solid-reactive': { dry: 1.18, oil: 1.25, label: 'Solid reactive' },
};

export const BALLS: BallSpec[] = [
  {
    id: 'house-plastic',
    brand: 'PinAction',
    name: 'House Ball',
    coverstock: 'plastic',
    grit: 4000,
    rg: 2.7,
    differential: 0.008,
    weightLb: 14,
    colors: ['#1d5fd1', '#7fb2ff', '#0b2a66'],
    description: 'The rack ball. Goes almost straight, which makes it the best choice for picking up spares.',
  },
  {
    id: 'urethane-classic',
    brand: 'PinAction',
    name: 'Old School Urethane',
    coverstock: 'urethane',
    grit: 2000,
    rg: 2.58,
    differential: 0.018,
    weightLb: 15,
    colors: ['#6b1a1a', '#c9573a', '#2a0b0b'],
    description: 'A smooth, controllable arc. Good on short and dry patterns.',
  },
  {
    id: 'pearl-skid-snap',
    brand: 'PinAction',
    name: 'Neon Snap Pearl',
    coverstock: 'pearl-reactive',
    grit: 3000,
    rg: 2.52,
    differential: 0.046,
    weightLb: 15,
    colors: ['#9b2bd6', '#ff4fd8', '#2b0b4a'],
    description: 'Polished pearl: skids through the front and snaps hard at the breakpoint.',
  },
  {
    id: 'hybrid-benchmark',
    brand: 'PinAction',
    name: 'Benchmark Hybrid',
    coverstock: 'hybrid-reactive',
    grit: 1500,
    rg: 2.5,
    differential: 0.048,
    weightLb: 15,
    colors: ['#0f6b4f', '#38d39f', '#052a20'],
    description: 'Your first ball out of the bag on a fresh house shot. Strong, smooth and predictable.',
  },
  {
    id: 'solid-heavyoil',
    brand: 'PinAction',
    name: 'Heavy Oil Solid',
    coverstock: 'solid-reactive',
    grit: 1000,
    rg: 2.48,
    differential: 0.054,
    weightLb: 15,
    colors: ['#1a1a1a', '#e04a1a', '#3a3a3a'],
    description: 'A sanded solid with a big core. Grabs the lane early: made for long, heavy oil.',
  },
];

export function getBall(id: string): BallSpec {
  return BALLS.find((b) => b.id === id) ?? BALLS[0];
}

/**
 * Friction multipliers for a ball, combining coverstock, surface and core.
 * Returns separate multipliers for oily and dry lane.
 */
export function ballGrip(ball: BallSpec): { dry: number; oil: number } {
  const cover = COVERSTOCK_GRIP[ball.coverstock];
  // Sanded surfaces (low grit) grab more in the oil and a little less on the
  // back end; polish does the opposite.
  const g = Math.log10(Math.min(6000, Math.max(300, ball.grit)) / 1500); // ~ -0.7 .. 0.6
  const oilSurface = 1 - 0.28 * g;
  const drySurface = 1 + 0.06 * g;
  // Track flare: more differential means more fresh cover meets the lane.
  const flare = 1 + 3.2 * (ball.differential - 0.035);
  return { dry: cover.dry * drySurface * flare, oil: cover.oil * oilSurface * flare };
}
