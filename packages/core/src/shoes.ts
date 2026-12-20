import { hashSeed, seededRandom } from './random';

/**
 * Shoes and sliding.
 *
 * The slide foot decides how a bowler finishes at the line. Performance shoes
 * have interchangeable slide soles and heels: a higher sole number slides
 * more, a lower heel number brakes harder (the usual numbering on
 * interchangeable bowling shoes). Approaches differ: some are sticky (humid
 * weather, a fresh coat of finish), some slick (dusty, dry), and they change
 * from day to day. Match the sole to the approach and the slide is smooth;
 * too much grip and you stick and pull the ball, too much slide and you
 * drift and push it. On the meter: a smaller release window and a release
 * that leans late (sticking) or early (sliding too far).
 *
 * House (rental) shoes slide on both feet with one fixed sole; entry shoes
 * have a fixed sole; performance shoes come with a set of soles and heels and
 * can be changed between shots, as on the lanes.
 */

export interface SoleOption {
  id: string;
  name: string;
  /** How much it slides: 1 (grippy) to 10 (very slick). */
  slide: number;
}

export interface HeelOption {
  id: string;
  name: string;
  /** How hard it brakes: 1 (hardest stop) to 8 (slides on). */
  brake: number;
}

export interface ShoeModel {
  id: string;
  brand: string;
  name: string;
  description: string;
  /** Price in the career pro shop. */
  price: number;
  /** Fixed (one sole, one heel) or interchangeable. */
  interchangeable: boolean;
  /** Soles this shoe takes; the first ones listed come with it. */
  soles: SoleOption[];
  heels: HeelOption[];
  /** How many soles and heels come in the box (the first of each list). */
  included: { soles: number; heels: number };
}

/** Numbered slide soles 1-10 and heels 1-8, as on most interchangeable shoes. */
const numberedSoles = (prefix: string, line: string): SoleOption[] =>
  Array.from({ length: 10 }, (_, i) => ({ id: `${prefix}-s${i + 1}`, name: `${line} S${i + 1}`, slide: i + 1 }));
const numberedHeels = (prefix: string): HeelOption[] =>
  Array.from({ length: 8 }, (_, i) => ({ id: `${prefix}-h${i + 1}`, name: `H${i + 1}`, brake: i + 1 }));
const reorder = <T extends { id: string }>(list: T[], first: string[]): T[] => [
  ...first.map((id) => list.find((x) => x.id === id)!),
  ...list.filter((x) => !first.includes(x.id)),
];

export const SHOES: ShoeModel[] = [
  {
    id: 'house',
    brand: 'House',
    name: 'Rental shoes',
    description: 'The counter shoes: they slide on both feet, one sole for every approach.',
    price: 0,
    interchangeable: false,
    soles: [{ id: 'house-sole', name: 'Rental sole', slide: 6 }],
    heels: [{ id: 'house-heel', name: 'Rental heel', brake: 5 }],
    included: { soles: 1, heels: 1 },
  },
  {
    id: 'dexter-ricky-iv',
    brand: 'Dexter',
    name: 'Ricky IV',
    description: 'A classic entry shoe with a fixed slide sole: comfortable, but one setup for every house.',
    price: 70,
    interchangeable: false,
    soles: [{ id: 'ricky-sole', name: 'Fixed microfiber sole', slide: 7 }],
    heels: [{ id: 'ricky-heel', name: 'Fixed rubber heel', brake: 3 }],
    included: { soles: 1, heels: 1 },
  },
  {
    id: 'dexter-sst-8-pro',
    brand: 'Dexter',
    name: 'SST 8 Pro',
    description: 'Interchangeable SST soles and heels; comes with the S8 slide sole and H5 heel.',
    price: 190,
    interchangeable: true,
    soles: reorder(numberedSoles('sst', 'SST'), ['sst-s8']),
    heels: reorder(numberedHeels('dex'), ['dex-h5']),
    included: { soles: 1, heels: 1 },
  },
  {
    id: 'dexter-the-9',
    brand: 'Dexter',
    name: 'THE 9',
    description: "Dexter's tour shoe with its own THE 9 sole system; comes with three soles and two heels.",
    price: 260,
    interchangeable: true,
    soles: reorder(numberedSoles('the9', 'THE 9'), ['the9-s6', 'the9-s8', 'the9-s10']),
    heels: reorder(numberedHeels('dex'), ['dex-h4', 'dex-h6']),
    included: { soles: 3, heels: 2 },
  },
  {
    id: '3g-tour-ultra',
    brand: '3G',
    name: 'Tour Ultra',
    description: 'Comes with four slide soles (cleated, backskin, deerskin, chrome) and three heels.',
    price: 240,
    interchangeable: true,
    soles: [
      { id: '3g-cleated', name: 'Cleated', slide: 2 },
      { id: '3g-backskin', name: 'Backskin', slide: 5 },
      { id: '3g-deerskin', name: 'Deerskin', slide: 7 },
      { id: '3g-chrome', name: 'Chrome', slide: 9 },
    ],
    heels: [
      { id: '3g-heel-rippled', name: 'Rippled rubber', brake: 2 },
      { id: '3g-heel-flat', name: 'Flat', brake: 5 },
      { id: '3g-heel-backskin', name: 'Backskin leather', brake: 7 },
    ],
    included: { soles: 4, heels: 3 },
  },
  {
    id: '3g-racer',
    brand: '3G',
    name: 'Racer',
    description: 'A lighter 3G performance shoe with interchangeable soles and heels; comes with two soles.',
    price: 200,
    interchangeable: true,
    soles: [
      { id: '3g-backskin', name: 'Backskin', slide: 5 },
      { id: '3g-deerskin', name: 'Deerskin', slide: 7 },
      { id: '3g-cleated', name: 'Cleated', slide: 2 },
      { id: '3g-chrome', name: 'Chrome', slide: 9 },
    ],
    heels: [
      { id: '3g-heel-flat', name: 'Flat', brake: 5 },
      { id: '3g-heel-rippled', name: 'Rippled rubber', brake: 2 },
      { id: '3g-heel-backskin', name: 'Backskin leather', brake: 7 },
    ],
    included: { soles: 2, heels: 1 },
  },
];

/** Shoe brands owned by a ball company (staff wear them): SPI owns 3G. */
export const SHOE_COMPANY: Record<string, string> = { '3G': 'spi' };
/** Price of an extra sole or heel. */
export const PART_PRICE = 25;

export function getShoe(id: string | undefined): ShoeModel {
  return SHOES.find((s) => s.id === id) ?? SHOES[0];
}

/** The shoes and slide-foot setup a bowler is wearing. */
export interface Footwear {
  shoeId: string;
  soleId: string;
  heelId: string;
}

export const HOUSE_SHOES: Footwear = { shoeId: 'house', soleId: 'house-sole', heelId: 'house-heel' };

/** A footwear setup with anything unknown replaced (by the shoe's first sole/heel). */
export function parseFootwear(raw: unknown): Footwear {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const shoe = getShoe(typeof r.shoeId === 'string' ? r.shoeId : undefined);
  const sole = shoe.soles.find((s) => s.id === r.soleId) ?? shoe.soles[0];
  const heel = shoe.heels.find((h) => h.id === r.heelId) ?? shoe.heels[0];
  return { shoeId: shoe.id, soleId: sole.id, heelId: heel.id };
}

// ---------------------------------------------------------------------------
// Approaches
// ---------------------------------------------------------------------------

/** How grippy each center's approaches usually are (0 slick to 10 sticky). */
export const CENTER_APPROACH: Record<string, number> = {
  'neon-nights': 5,
  'maple-grove': 6.5,
  'orbit-cosmic': 4,
  'starlite-72': 7,
  'championship-arena': 4.5,
};

export interface Approach {
  /** 0 (slick) to 10 (sticky). */
  grip: number;
  label: string;
}

export function approachLabel(grip: number): string {
  if (grip >= 7.5) return 'very sticky';
  if (grip >= 6) return 'sticky';
  if (grip > 4) return 'medium';
  if (grip > 2.5) return 'slick';
  return 'very slick';
}

/**
 * Today's approaches at a center: its usual grip, give or take the weather
 * (fixed by `day`, e.g. the game's id).
 */
export function approachFor(centerId: string, day: string): Approach {
  const base = CENTER_APPROACH[centerId] ?? 5;
  const swing = (seededRandom(hashSeed(`approach:${centerId}:${day}`))() - 0.5) * 3;
  const grip = Math.round(Math.max(0, Math.min(10, base + swing)) * 10) / 10;
  return { grip, label: approachLabel(grip) };
}

/** The sole that suits an approach best (stickier approaches need more slide). */
export function idealSlide(grip: number): number {
  return Math.max(1, Math.min(10, 1.5 + grip * 0.9));
}

export interface Footwork {
  /** Effective slide minus the ideal: below 0 sticks, above 0 slides too far. */
  mismatch: number;
  /** Multiplies the release window (1 = no effect). */
  accuracy: number;
  /** Added to the release timing: negative leans late (pulled), positive early (pushed). */
  timingBias: number;
  /** For the player: how the slide feels. */
  feel: 'sticking' | 'a little short' | 'smooth' | 'a little long' | 'sliding too far';
  /** The slide's length change at the line, in metres (for the bowler's animation). */
  slideOffset: number;
}

/** How the slide goes with this footwear on this approach. */
export function footwork(f: Footwear, approach: Approach): Footwork {
  const shoe = getShoe(f.shoeId);
  const sole = shoe.soles.find((s) => s.id === f.soleId) ?? shoe.soles[0];
  const heel = shoe.heels.find((h) => h.id === f.heelId) ?? shoe.heels[0];
  // The heel finishes the slide: a braking heel shortens it a little.
  const effective = sole.slide + (heel.brake - 4.5) * 0.25;
  const mismatch = Math.round((effective - idealSlide(approach.grip)) * 10) / 10;
  const m = Math.abs(mismatch);
  // Within about one sole of ideal there's no real cost.
  const over = Math.max(0, m - 0.8);
  const accuracy = Math.max(0.55, 1 - 0.09 * over);
  const timingBias = over === 0 ? 0 : Math.sign(mismatch) * Math.min(0.05, 0.012 * over);
  const feel =
    mismatch <= -2.5
      ? 'sticking'
      : mismatch < -0.8
        ? 'a little short'
        : mismatch <= 0.8
          ? 'smooth'
          : mismatch < 2.5
            ? 'a little long'
            : 'sliding too far';
  return { mismatch, accuracy, timingBias, feel, slideOffset: Math.max(-0.25, Math.min(0.25, mismatch * 0.06)) };
}

/** The sole (of those available) that suits this approach best. */
export function bestSole(shoe: ShoeModel, soleIds: string[], approach: Approach): SoleOption {
  const target = idealSlide(approach.grip);
  return shoe.soles
    .filter((s) => soleIds.includes(s.id))
    .reduce((best, s) => (Math.abs(s.slide - target) < Math.abs(best.slide - target) ? s : best));
}

/** Shoe rules of a contract: staff of a company that makes shoes wear theirs in events. */
export function shoesAllowed(contractCompanyId: string | null | undefined, shoeId: string): string | null {
  if (!contractCompanyId) return null;
  const owner = Object.entries(SHOE_COMPANY).find(([, company]) => company === contractCompanyId)?.[0];
  if (!owner || getShoe(shoeId).brand === owner) return null;
  return `Your contract: wear ${owner} shoes in events`;
}
