/**
 * Leagues: bowlers meet weekly (here: bowl their series any time that week),
 * paired head-to-head in a round robin, with handicap so different skill
 * levels compete fairly.
 *
 * Handicap = floor((base - average) x percent), never negative. For example
 * at 90% of 220, a 160 bowler gets 54 pins a game and a 230 bowler gets 0.
 */
export function handicap(average: number | null, base: number, percent: number): number {
  if (average == null) return 0;
  return Math.max(0, Math.floor(((base - average) * percent) / 100));
}

/** An average is truncated, as in real leagues. */
export function average(scores: number[]): number | null {
  return scores.length ? Math.floor(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
}

/**
 * Round-robin pairings for a week (circle method): everyone meets everyone
 * once before anyone meets twice. With an odd number, one bowler each week
 * has no opponent (null) and bowls against their own average.
 */
export function roundRobin<T>(players: T[], week: number): [T, T | null][] {
  const list: (T | null)[] = [...players];
  if (list.length % 2) list.push(null);
  const n = list.length;
  if (n < 2) return list.filter((p): p is T => p !== null).map((p) => [p, null]);
  const rounds = n - 1;
  const r = (((week - 1) % rounds) + rounds) % rounds;
  // Rotate everyone but the first.
  const fixed = list[0];
  const rest = list.slice(1);
  const rotated = [...rest.slice(rest.length - r), ...rest.slice(0, rest.length - r)];
  const order = [fixed, ...rotated];
  const pairs: [T, T | null][] = [];
  for (let i = 0; i < n / 2; i++) {
    const a = order[i];
    const b = order[n - 1 - i];
    if (a === null && b === null) continue;
    if (a === null) pairs.push([b as T, null]);
    else pairs.push([a, b]);
  }
  return pairs;
}

export interface WeekEntry {
  /** Scratch game scores bowled this week (possibly fewer than required). */
  games: number[];
  handicap: number;
  /** For the bowler without an opponent: their average (the "blind"). */
  average: number | null;
}

/**
 * Points for one pairing in one week: a point for each game won with
 * handicap and a point for the series (ties split). A game not bowled loses
 * to one that was. A bowler without an opponent bowls against their own
 * average plus handicap.
 */
export function matchPoints(a: WeekEntry, b: WeekEntry | null, gamesPerWeek: number): [number, number] {
  const opp: WeekEntry = b ?? { games: Array(gamesPerWeek).fill(a.average ?? 0), handicap: a.handicap, average: a.average };
  let pa = 0;
  let pb = 0;
  let sa = 0;
  let sb = 0;
  for (let g = 0; g < gamesPerWeek; g++) {
    const ga = a.games[g];
    const gb = opp.games[g];
    const ha = ga == null ? null : ga + a.handicap;
    const hb = gb == null ? null : gb + opp.handicap;
    sa += ha ?? 0;
    sb += hb ?? 0;
    if (ha == null && hb == null) continue;
    if (hb == null || (ha != null && ha > hb)) pa += 1;
    else if (ha == null || hb > ha) pb += 1;
    else {
      pa += 0.5;
      pb += 0.5;
    }
  }
  if (sa > sb) pa += 1;
  else if (sb > sa) pb += 1;
  else if (sa > 0) {
    pa += 0.5;
    pb += 0.5;
  }
  return [pa, b ? pb : 0];
}

// ---------------------------------------------------------------------------
// Tournaments: single-elimination brackets.
// ---------------------------------------------------------------------------

export function bracketSize(entrants: number): number {
  let n = 1;
  while (n < entrants) n *= 2;
  return Math.max(2, n);
}

/**
 * Seed numbers in bracket order, so the top seeds meet as late as possible
 * (1 v 8, 4 v 5, 2 v 7, 3 v 6 for eight).
 */
export function bracketOrder(size: number): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
}

/**
 * First-round matches for entrants already sorted by seed (best first).
 * Missing seeds are byes, which fall to the top seeds.
 */
export function firstRound<T>(seeded: T[]): [T | null, T | null][] {
  const size = bracketSize(seeded.length);
  const order = bracketOrder(size);
  const at = (seed: number) => (seed <= seeded.length ? seeded[seed - 1] : null);
  const pairs: [T | null, T | null][] = [];
  for (let i = 0; i < size; i += 2) pairs.push([at(order[i]), at(order[i + 1])]);
  return pairs;
}

/** Rounds in a bracket for this many entrants. */
export function roundCount(entrants: number): number {
  return Math.log2(bracketSize(entrants));
}

export function roundName(round: number, rounds: number): string {
  const fromEnd = rounds - round;
  if (fromEnd === 0) return 'Final';
  if (fromEnd === 1) return 'Semifinals';
  if (fromEnd === 2) return 'Quarterfinals';
  return `Round ${round}`;
}

/**
 * Decides a match: higher score (with handicap if used) wins; a tie goes to
 * the higher seed (lower seed number).
 */
export function matchWinner(a: { score: number; seed: number }, b: { score: number; seed: number }): 'a' | 'b' {
  if (a.score !== b.score) return a.score > b.score ? 'a' : 'b';
  return a.seed < b.seed ? 'a' : 'b';
}

/** How many bowlers make a stepladder final. */
export const STEPLADDER_SIZE = 5;

/**
 * A stepladder final (as on TV): the qualifiers, best first, are cut to the
 * top five; the lowest two bowl first, the winner meets the next seed up,
 * and so on, until the title match against the top seed. Returns one match
 * per round: round 1 has both bowlers, later rounds only the waiting seed
 * (`player2`); `player1` is the winner of the round before.
 */
export function stepladder<T>(qualifiers: T[]): { round: number; player1: T | null; player2: T }[] {
  const k = Math.min(STEPLADDER_SIZE, qualifiers.length);
  if (k < 2) return [];
  const seed = (s: number) => qualifiers[s - 1];
  const rounds: { round: number; player1: T | null; player2: T }[] = [{ round: 1, player1: seed(k), player2: seed(k - 1) }];
  for (let r = 2; r <= k - 1; r++) rounds.push({ round: r, player1: null, player2: seed(k - r) });
  return rounds;
}

export function stepladderRoundName(round: number, rounds: number): string {
  return round === rounds ? 'Title match' : `Match ${round}`;
}

/** A missing bowler's score in a team game, as in real leagues: their average less ten. */
export const BLIND_PENALTY = 10;

/**
 * A team's week, for `matchPoints`: game g is the sum of its bowlers' game g
 * and the team handicap is the sum of theirs. A team game counts once every
 * bowler has bowled it; when the week is over, a bowler who didn't counts
 * as a blind (their average less ten).
 */
export function teamEntry(members: WeekEntry[], gamesPerWeek: number, weekOver: boolean): WeekEntry {
  const games: number[] = [];
  for (let g = 0; g < gamesPerWeek; g++) {
    let total = 0;
    let complete = members.length > 0;
    for (const m of members) {
      const s = m.games[g];
      if (s != null) total += s;
      else if (weekOver) total += Math.max(0, (m.average ?? 0) - BLIND_PENALTY);
      else complete = false;
    }
    if (!complete) break;
    games.push(total);
  }
  const avgs = members.map((m) => m.average);
  return {
    games,
    handicap: members.reduce((s, m) => s + m.handicap, 0),
    average: avgs.some((a) => a == null) && avgs.every((a) => a == null) ? null : avgs.reduce<number>((s, a) => s + (a ?? 0), 0),
  };
}
