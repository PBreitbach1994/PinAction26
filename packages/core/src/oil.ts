import { BOARDS, FOUL_TO_HEADPIN, xToBoard } from './lane';
import { FT } from './units';
import { lubrication } from './contact';
import { NAMED_PATTERNS, type NamedPatternSpec } from './namedPatterns';

/**
 * An oil pattern: how much oil is on each board at each foot down the lane.
 *
 * `units[foot][board-1]` is the oil depth in "units". 1.0 is a typical heavy
 * centre-lane application; 0 is a dry lane. The grid has one row per foot from
 * the foul line (row 0) to the head pin (row 59).
 */
export interface OilPatternDef {
  id: string;
  name: string;
  /** Pattern length in feet. */
  length: number;
  description: string;
  difficulty: 'recreational' | 'challenge' | 'sport';
  /** Oil on a board at a distance (both 1-based board, distance in ft). */
  shape: (board: number, ft: number) => number;
  /** Published numbers, for named patterns. */
  volumeMl?: number;
  ratio?: number;
  sourceUrl?: string;
}

export interface OilGrid {
  def: OilPatternDef;
  units: Float32Array[]; // [foot][boardIndex]
}

export const FEET = Math.ceil(FOUL_TO_HEADPIN / FT);

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Distance (in boards) from the centre board. */
const fromCentre = (board: number) => Math.abs(board - 20);

/**
 * Helper for a "crowned" pattern: heavy in the middle, lighter towards the
 * edges, tapering off at the end of the pattern.
 */
export function crowned(opts: {
  length: number;
  centre: number;
  edge: number;
  /** Boards from centre where the heavy section starts tapering. */
  crownWidth: number;
  /** Feet over which the oil tapers off at the end of the pattern. */
  taper: number;
  /** Boards over which the centre volume blends into the edge volume. */
  spread?: number;
}) {
  const spread = opts.spread ?? 10;
  return (board: number, ft: number) => {
    const d = fromCentre(board);
    const across = opts.edge + (opts.centre - opts.edge) * (1 - smoothstep(opts.crownWidth, opts.crownWidth + spread, d));
    const outside = d > 17 ? 0.25 : 1; // the outermost 2-3 boards get little oil
    const down = 1 - smoothstep(opts.length - opts.taper, opts.length, ft);
    return across * outside * down;
  };
}

/**
 * Builds a pattern from its published numbers. Ratio sets how much drier the
 * outside is than the middle; volume per foot sets how slick the middle is
 * (scaled so a typical 39 ft, 22.4 mL house shot has the same centre oil as
 * the house-40 pattern).
 */
export function namedPattern(spec: NamedPatternSpec): OilPatternDef {
  const perFoot = spec.volumeMl / spec.length;
  const centre = Math.min(1.6, perFoot / (22.4 / 39));
  // The edge never gets fully dry: real patterns still have a little oil outside.
  const edge = Math.max(0.12, centre / spec.ratio);
  return {
    id: spec.id,
    name: spec.name,
    length: spec.length,
    difficulty: spec.difficulty,
    description: spec.description,
    volumeMl: spec.volumeMl,
    ratio: spec.ratio,
    sourceUrl: spec.sourceUrl,
    shape: crowned({ length: spec.length, centre, edge, crownWidth: 8, taper: 4, spread: 10 }),
  };
}

export const OIL_PATTERNS: OilPatternDef[] = [
  {
    id: 'house-40',
    name: 'House Shot (40 ft)',
    length: 40,
    difficulty: 'recreational',
    description:
      'The typical league pattern. Lots of oil in the middle and much less outside, so missing a little right still hooks back to the pocket.',
    shape: crowned({ length: 40, centre: 1.0, edge: 0.28, crownWidth: 8, taper: 4 }),
  },
  {
    id: 'short-33',
    name: 'Short Sport (33 ft)',
    length: 33,
    difficulty: 'sport',
    description:
      'A short, flat sport pattern. The ball reaches the dry back end early and hooks hard. Play straighter, closer to the edge.',
    shape: crowned({ length: 33, centre: 0.8, edge: 0.62, crownWidth: 10, taper: 3 }),
  },
  {
    id: 'medium-38',
    name: 'Medium Sport (38 ft)',
    length: 38,
    difficulty: 'sport',
    description: 'A flat, medium-length sport pattern. No help from the lane: misses are punished in both directions.',
    shape: crowned({ length: 38, centre: 0.85, edge: 0.65, crownWidth: 9, taper: 3 }),
  },
  {
    id: 'long-45',
    name: 'Long Sport (45 ft)',
    length: 45,
    difficulty: 'challenge',
    description:
      'A long pattern with lots of oil. The ball skids a long way, so it takes speed control, revs and a strong ball to get to the pocket.',
    shape: crowned({ length: 45, centre: 1.0, edge: 0.55, crownWidth: 9, taper: 4 }),
  },
  {
    id: 'dry',
    name: 'Dry Lane',
    length: 0,
    difficulty: 'challenge',
    description: 'No oil at all. Every ball hooks early and hard: throw it straight and slow down your revs.',
    shape: () => 0,
  },
];

OIL_PATTERNS.push(...NAMED_PATTERNS.map(namedPattern));

export function getOilPattern(id: string): OilPatternDef {
  return OIL_PATTERNS.find((p) => p.id === id) ?? OIL_PATTERNS[0];
}

export function createOilGrid(def: OilPatternDef): OilGrid {
  const units: Float32Array[] = [];
  for (let f = 0; f < FEET; f++) {
    const row = new Float32Array(BOARDS);
    for (let b = 1; b <= BOARDS; b++) row[b - 1] = Math.max(0, def.shape(b, f + 0.5));
    units.push(row);
  }
  return { def, units };
}

export function cloneOilGrid(grid: OilGrid): OilGrid {
  return { def: grid.def, units: grid.units.map((r) => new Float32Array(r)) };
}

/** Oil depth under a point on the lane (bilinear interpolation). */
export function oilAt(grid: OilGrid, x: number, z: number): number {
  const ft = Math.min(FEET - 1.001, Math.max(0, -z / FT - 0.5));
  const b = Math.min(BOARDS - 1.001, Math.max(0, xToBoard(x) - 1));
  const f0 = Math.floor(ft);
  const b0 = Math.floor(b);
  const tf = ft - f0;
  const tb = b - b0;
  const r0 = grid.units[f0];
  const r1 = grid.units[f0 + 1];
  const top = r0[b0] * (1 - tb) + r0[b0 + 1] * tb;
  const bot = r1[b0] * (1 - tb) + r1[b0 + 1] * tb;
  return top * (1 - tf) + bot * tf;
}

/**
 * How much the oil reduces friction: 0 for a dry lane, close to 1 under a
 * heavy application. Saturates, so extra oil beyond ~1 unit matters little.
 */
export function oilCoverage(units: number): number {
  return lubrication(units, 2000);
}

/**
 * How lane wear works (applyBreakdown). Tuning choices, not measured values:
 * no study publishes how much oil a ball moves per shot, so these were set
 * so a lane "transitions" over a few games rather than a few shots.
 */
export const BREAKDOWN = {
  /** Share of the oil under the ball's track (3 boards) it picks up per foot. */
  pickup: 0.035,
  /** Share of the oil it is carrying that it lays back down per foot, under itself. */
  deposit: 0.05,
  /** Share of the oil it is carrying that the cover soaks up (or flings off) per foot. */
  absorb: 0.1,
};

/**
 * Lane wear. Every shot picks up some oil from the boards under the ball and
 * carries it on the ball's surface. As it rolls on it lays some of that oil
 * down again under itself (carry-down: oil dragged down the lane, and across
 * it as the ball hooks), and its cover soaks up the rest. Over a session the
 * track dries out (the ball hooks earlier) while a little oil builds up past
 * the pattern (the ball skids a bit further there).
 */
export function applyBreakdown(grid: OilGrid, path: ReadonlyArray<{ x: number; z: number }>, rates = BREAKDOWN) {
  let held = 0;
  let lastFoot = -1;
  for (const p of path) {
    const foot = Math.floor(-p.z / FT);
    if (foot < 0 || foot >= FEET || foot === lastFoot) continue;
    lastFoot = foot;
    const board = Math.round(xToBoard(p.x));
    const row = grid.units[foot];
    // The ball's oil ring is about 3 boards wide.
    const under: number[] = [];
    for (let b = board - 1; b <= board + 1; b++) if (b >= 1 && b <= BOARDS) under.push(b - 1);
    if (!under.length) continue;
    // Lay down some of what it carries, then pick up from what's here.
    const laid = held * rates.deposit;
    held -= laid + held * rates.absorb;
    for (const i of under) row[i] += laid / under.length;
    for (const i of under) {
      const taken = row[i] * rates.pickup;
      row[i] -= taken;
      held += taken;
    }
  }
}

export { crowned as crownedForTuning };
