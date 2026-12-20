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
  /** Where the published specs came from: the maker, or a retailer when the maker publishes none. */
  specFrom?: 'manufacturer' | 'retailer';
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

/** A particular ball as drilled and surfaced (what a bowler actually throws). */
export interface BallSetup {
  layout?: Layout;
  /** Current surface grit (after a resurface, and as worn); defaults to the factory finish. */
  grit?: number;
  /** How saturated with oil the cover is, 0 (fresh) to 1 (dead); see wear.ts. */
  soak?: number;
}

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
