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
 * The PinAction "house" balls are always available; the catalogue of real,
 * current market balls (with published specs) is in catalogue.ts.
 */
import { CATALOGUE } from './catalogue';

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
  /** Published details (catalogue balls). */
  coverstockName?: string;
  coreName?: string;
  coreType?: 'symmetric' | 'asymmetric';
  /** Intermediate differential (asymmetric cores). */
  massBias?: number | null;
  finish?: string;
  year?: number;
  /** Price in the career pro shop. */
  price?: number;
  sourceUrl?: string;
}

/**
 * A drilling layout, in the simplified "dual angle" terms pro shops use:
 *  - pinToPapIn: distance from the pin to the bowler's positive axis point.
 *    About 3 3/8 in gives the most track flare (most hook); much closer or
 *    further gives less.
 *  - drillAngleDeg: angle between the pin and the bowler's PAP-to-VAL line.
 *    Low angles (~20-40) make the ball read the lane earlier and smoother;
 *    high angles (~60-90) push the hook later and make it sharper.
 */
export interface Layout {
  pinToPapIn: number;
  drillAngleDeg: number;
}

export const LAYOUT_PRESETS: { id: string; name: string; layout: Layout; description: string }[] = [
  {
    id: 'benchmark',
    name: 'Benchmark (50° x 4½")',
    layout: { pinToPapIn: 4.5, drillAngleDeg: 50 },
    description: 'Balanced: a medium, predictable hook.',
  },
  {
    id: 'early',
    name: 'Early & strong (30° x 3⅜")',
    layout: { pinToPapIn: 3.375, drillAngleDeg: 30 },
    description: 'Max flare and an early, smooth read. For heavy oil.',
  },
  {
    id: 'skid-snap',
    name: 'Skid / snap (70° x 4")',
    layout: { pinToPapIn: 4, drillAngleDeg: 70 },
    description: 'Gets down the lane, then turns hard. For medium oil and speed.',
  },
  {
    id: 'control',
    name: 'Control (45° x 5½")',
    layout: { pinToPapIn: 5.5, drillAngleDeg: 45 },
    description: 'Less flare and a smoother arc. Good on dry lanes.',
  },
  {
    id: 'max-length',
    name: 'Max length (80° x 5")',
    layout: { pinToPapIn: 5, drillAngleDeg: 80 },
    description: 'As much length as the ball can give, then an angular move.',
  },
];

export const DEFAULT_LAYOUT: Layout = LAYOUT_PRESETS[0].layout;

/** How much of a core's differential becomes track flare at this pin distance (0.5 .. 1). */
export function flareFactor(pinToPapIn: number): number {
  const p = Math.min(6.75, Math.max(0, pinToPapIn));
  return 0.5 + 0.5 * Math.sin((Math.PI * p) / 6.75);
}

/** A particular ball as drilled and surfaced (what a bowler actually throws). */
export interface BallSetup {
  layout?: Layout;
  /** Current surface grit (after a resurface); defaults to the factory finish. */
  grit?: number;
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

/** PinAction's own house balls (always available). */
export const HOUSE_BALLS: BallSpec[] = [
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

/** Every ball: house balls first, then the real-world catalogue. */
export const BALLS: BallSpec[] = [...HOUSE_BALLS, ...CATALOGUE];

const byId = new Map(BALLS.map((b) => [b.id, b]));

export function getBall(id: string): BallSpec {
  return byId.get(id) ?? HOUSE_BALLS[0];
}

/**
 * Friction multipliers for a ball, combining coverstock, surface and core.
 * Returns separate multipliers for oily and dry lane.
 */
export function ballGrip(ball: BallSpec, setup: BallSetup = {}): { dry: number; oil: number } {
  const cover = COVERSTOCK_GRIP[ball.coverstock];
  const layout = setup.layout ?? DEFAULT_LAYOUT;
  // Sanded surfaces (low grit) grab more in the oil and a little less on the
  // back end; polish does the opposite.
  const grit = setup.grit ?? ball.grit;
  const g = Math.log10(Math.min(6000, Math.max(300, grit)) / 1500); // ~ -0.7 .. 0.6
  const oilSurface = 1 - 0.28 * g;
  const drySurface = 1 + 0.06 * g;
  // Track flare: more (effective) differential means more fresh cover meets
  // the lane. Normalised so the benchmark layout gives the core's rated flare.
  const effectiveDiff = (ball.differential * flareFactor(layout.pinToPapIn)) / flareFactor(DEFAULT_LAYOUT.pinToPapIn);
  const flare = 1 + 3.2 * (effectiveDiff - 0.035);
  // Drill angle: low reads earlier (more grip in the oil), high saves energy
  // for the back end. t is -1 at 10 degrees, 0 at 50, +1 at 90.
  const t = Math.max(-1, Math.min(1, (layout.drillAngleDeg - 50) / 40));
  const oilAngle = 1 - 0.15 * t;
  const dryAngle = 1 + 0.08 * t;
  // Asymmetric cores add a little more back-end response.
  const asym = 1 + 2 * (ball.massBias ?? 0);
  return {
    dry: cover.dry * drySurface * flare * dryAngle * asym,
    oil: cover.oil * oilSurface * flare * oilAngle,
  };
}
