import { PIN_SPOTS } from './lane';
import { OIL_PATTERNS } from './oil';
import { hashSeed, seededRandom } from './random';
import { isSplit } from './scoring';
import type { PinPlacement } from './sim';

/**
 * Challenges: short drills, each a fixed number of balls.
 *  - spares: a set leave is racked each ball; a point for clearing it.
 *  - exact: a full rack each ball; a point for knocking down exactly `target`.
 *  - strikes: a full rack each ball; points for strikes, with a bonus for streaks.
 *
 * A challenge is pure data plus scoring rules, so the server recomputes
 * the score from the saved balls instead of trusting the client.
 */
export type ChallengeKind = 'spares' | 'exact' | 'strikes';

export interface ChallengeDef {
  id: string;
  name: string;
  description: string;
  kind: ChallengeKind;
  balls: number;
  patternId: string;
  /** spares: the leaves, used in order (repeating). */
  leaves?: number[][];
  /** exact: how many pins to knock down. */
  target?: number;
  /** A great score, for the "gold" badge. */
  gold: number;
}

/** Well-known leaves, by difficulty. */
export const LEAVES: Record<string, number[]> = {
  '10 pin': [10],
  '7 pin': [7],
  '6-10': [6, 10],
  '3-6-10': [3, 6, 10],
  '2-4-5-8 (bucket)': [2, 4, 5, 8],
  '1-2-4-7 (washout)': [1, 2, 4, 7],
  '3-10 (baby split)': [3, 10],
  '5-7': [5, 7],
  '4-7-10': [4, 7, 10],
  '4-6': [4, 6],
  '7-10': [7, 10],
};

const L = (...names: string[]) => names.map((n) => LEAVES[n]);

export const CHALLENGES: ChallengeDef[] = [
  {
    id: 'corner-pins',
    name: 'Corner pins',
    description: 'Ten shots at the 10 pin and 7 pin. Every league bowler needs these.',
    kind: 'spares',
    balls: 10,
    patternId: 'house-40',
    leaves: L('10 pin', '7 pin'),
    gold: 9,
  },
  {
    id: 'spare-ladder',
    name: 'Spare ladder',
    description: 'Common spares, getting harder: from the 6-10 to the washout.',
    kind: 'spares',
    balls: 10,
    patternId: 'house-40',
    leaves: L(
      '6-10',
      '3-6-10',
      '2-4-5-8 (bucket)',
      '1-2-4-7 (washout)',
      '10 pin',
      '7 pin',
      '3-6-10',
      '2-4-5-8 (bucket)',
      '6-10',
      '1-2-4-7 (washout)',
    ),
    gold: 8,
  },
  {
    id: 'split-school',
    name: 'Split school',
    description: 'Baby splits to the 7-10. A point for every one you make.',
    kind: 'spares',
    balls: 10,
    patternId: 'house-40',
    leaves: L('3-10 (baby split)', '5-7', '4-6', '4-7-10', '7-10'),
    gold: 4,
  },
  {
    id: 'exactly-seven',
    name: 'Exactly seven',
    description: 'Knock down exactly 7 pins, ten times. Control, not power.',
    kind: 'exact',
    balls: 10,
    patternId: 'house-40',
    target: 7,
    gold: 5,
  },
  {
    id: 'strike-streak',
    name: 'Strike streak',
    description: 'Twelve balls at a full rack. Strikes score, streaks score double.',
    kind: 'strikes',
    balls: 12,
    patternId: 'house-40',
    gold: 18,
  },
  {
    id: 'sport-strikes',
    name: 'Sport shot strikes',
    description: 'Twelve balls on a flat medium sport pattern. Find the pocket fast.',
    kind: 'strikes',
    balls: 12,
    patternId: 'medium-38',
    gold: 12,
  },
];

export function getChallenge(id: string): ChallengeDef | undefined {
  return CHALLENGES.find((c) => c.id === id);
}

/** Pins standing before ball `i` (0-based). */
export function challengeRack(def: ChallengeDef, i: number): number[] {
  if (def.kind === 'spares') {
    const leaves = def.leaves!;
    return [...leaves[i % leaves.length]];
  }
  return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
}

export function challengePlacements(def: ChallengeDef, i: number): PinPlacement[] {
  return challengeRack(def, i).map((num) => ({ num, x: PIN_SPOTS[num - 1].x, z: PIN_SPOTS[num - 1].z }));
}

/**
 * Points for each ball, given the pins left standing after each one.
 * Throws if a ball's result isn't possible from its rack.
 */
export function scoreChallenge(def: ChallengeDef, standingAfter: number[][]): { perBall: number[]; total: number } {
  if (standingAfter.length > def.balls) throw new Error(`This challenge has ${def.balls} balls`);
  const perBall: number[] = [];
  let streak = 0;
  standingAfter.forEach((after, i) => {
    const before = challengeRack(def, i);
    for (const p of after) if (!before.includes(p)) throw new Error(`pin ${p} was not standing before ball ${i + 1}`);
    if (new Set(after).size !== after.length) throw new Error('standing pins repeat');
    const down = before.length - after.length;
    let pts = 0;
    if (def.kind === 'spares') pts = after.length === 0 ? 1 : 0;
    else if (def.kind === 'exact') pts = down === def.target ? 1 : 0;
    else {
      if (after.length === 0) {
        streak++;
        pts = streak >= 2 ? 2 : 1;
      } else streak = 0;
    }
    perBall.push(pts);
  });
  return { perBall, total: perBall.reduce((a, b) => a + b, 0) };
}

/** The best possible score (for display). */
export function maxChallengeScore(def: ChallengeDef): number {
  return def.kind === 'strikes' ? 2 * def.balls - 1 : def.balls;
}

/** Today's challenge, the same for everyone: a date like "2026-12-17" picks it. */
export function dailyChallenge(date: string): ChallengeDef {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('date must be YYYY-MM-DD');
  const rand = seededRandom(hashSeed(`daily:${date}`));
  const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  const kind = pick<ChallengeKind>(['spares', 'spares', 'exact', 'strikes']);
  const patternId = pick(OIL_PATTERNS.filter((p) => p.id !== 'dry').map((p) => p.id));
  const base = { id: `daily-${date}`, name: `Daily challenge ${date}`, patternId };
  if (kind === 'spares') {
    // Ten leaves drawn from the list, avoiding the very hardest splits too often.
    const names = Object.keys(LEAVES);
    const leaves = Array.from({ length: 10 }, () => LEAVES[pick(names)]);
    const splits = leaves.filter((l) => isSplit(l)).length;
    return { ...base, description: 'Ten spares, the same for everyone today.', kind, balls: 10, leaves, gold: Math.max(5, 9 - splits) };
  }
  if (kind === 'exact') {
    const target = 5 + Math.floor(rand() * 5); // 5..9
    return { ...base, description: `Knock down exactly ${target} pins, ten times.`, kind, balls: 10, target, gold: 5 };
  }
  return { ...base, description: 'Twelve balls at a full rack: strikes score, streaks score double.', kind, balls: 12, gold: 15 };
}
