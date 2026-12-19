import { addRoll, isGameComplete, newGame, pinsForNextBall, totalScore, type PlayerGame } from './scoring';
import { getStyle, physicalGame, type BowlerStyle, type Release } from './bowler';
import { hashSeed, seededRandom } from './random';
import type { ActiveContract, ContractRecord } from './contracts';

/**
 * Career mode: a bowler who improves with play. Progress comes from two
 * places, as requested: the bowler's own attributes grow with experience,
 * and better equipment (bought with prize money) matters a lot.
 *
 * Everything here is pure and deterministic so the server can recompute it.
 */

export const ATTRIBUTES = ['accuracy', 'power', 'revs', 'control'] as const;
export type Attribute = (typeof ATTRIBUTES)[number];
export type Attributes = Record<Attribute, number>;

export const ATTRIBUTE_INFO: Record<Attribute, { name: string; description: string }> = {
  accuracy: { name: 'Accuracy', description: 'A wider window on the release line: small timing misses cost less.' },
  power: { name: 'Power', description: 'More top-end ball speed.' },
  revs: { name: 'Revs', description: 'A higher rev rate: more hook and better pin carry.' },
  control: { name: 'Control', description: 'A slower swing meter, so it is easier to stop where you want.' },
};

export const ATTRIBUTE_MIN = 20;
export const ATTRIBUTE_MAX = 99;
export const STARTING_ATTRIBUTES: Attributes = { accuracy: 35, power: 35, revs: 35, control: 35 };
export const POINTS_PER_LEVEL = 3;
/** The highest level a bowler can reach. */
export const MAX_LEVEL = 60;
export const STARTING_MONEY = 150;

export interface CareerState {
  version: 1;
  styleId: string;
  hand: 'right' | 'left';
  level: number;
  xp: number;
  money: number;
  attributes: Attributes;
  unspentPoints: number;
  eventsPlayed: number;
  eventsWon: number;
  /** Highest tier entered so far. */
  bestTier: number;
  /** The bowler's own measured release (from a sensor or tracker), if entered: their starting point. */
  release?: Release | null;
  /** A sponsorship contract (see contracts.ts). */
  contract?: ActiveContract | null;
  /** Past contracts, newest first. */
  contractHistory?: ContractRecord[];
}

export function newCareer(styleId: string, hand: 'right' | 'left'): CareerState {
  return {
    version: 1,
    styleId,
    hand,
    level: 1,
    xp: 0,
    money: STARTING_MONEY,
    attributes: { ...STARTING_ATTRIBUTES },
    unspentPoints: 0,
    eventsPlayed: 0,
    eventsWon: 0,
    bestTier: 0,
  };
}

/** XP needed to go from `level` to `level + 1`. */
export function xpForLevel(level: number): number {
  return Math.round(120 * level ** 1.35);
}

export interface GameResultForXp {
  score: number;
  strikes: number;
  spares: number;
  splitsConverted: number;
}

/** Experience for one finished game. Rewards good bowling, but every game counts. */
export function xpForGame(g: GameResultForXp): number {
  return 25 + Math.floor(g.score / 4) + g.strikes * 4 + g.spares * 2 + g.splitsConverted * 10;
}

/** Adds XP, levelling up as many times as it covers. Returns the new state and levels gained. */
export function addXp(state: CareerState, xp: number): { state: CareerState; levelsGained: number } {
  const s = { ...state, attributes: { ...state.attributes } };
  s.xp += Math.max(0, Math.floor(xp));
  let gained = 0;
  while (s.level < MAX_LEVEL && s.xp >= xpForLevel(s.level)) {
    s.xp -= xpForLevel(s.level);
    s.level++;
    s.unspentPoints += POINTS_PER_LEVEL;
    gained++;
  }
  return { state: s, levelsGained: gained };
}

/** Puts unspent points into attributes. Throws if the spend isn't allowed. */
export function spendPoints(state: CareerState, spend: Partial<Attributes>): CareerState {
  const s = { ...state, attributes: { ...state.attributes } };
  let total = 0;
  for (const a of ATTRIBUTES) {
    const n = spend[a] ?? 0;
    if (!Number.isInteger(n) || n < 0) throw new Error(`Invalid points for ${a}`);
    if (s.attributes[a] + n > ATTRIBUTE_MAX) throw new Error(`${ATTRIBUTE_INFO[a].name} can't go above ${ATTRIBUTE_MAX}`);
    s.attributes[a] += n;
    total += n;
  }
  if (total > s.unspentPoints) throw new Error('Not enough points');
  s.unspentPoints -= total;
  return s;
}

/**
 * What the attributes do to the bowler's physical game: the style sets the
 * shape (rev rate, tilt, speed band), attributes scale it.
 *
 * With a measured release (the bowler's own numbers), that release is the
 * starting point instead: at the starting attributes they throw exactly
 * their own numbers, and Power and Revs grow from there.
 */
export function careerBowler(state: Pick<CareerState, 'styleId' | 'attributes' | 'release'>): BowlerStyle & { meterFallTime: number } {
  const style = getStyle(state.styleId);
  const a = state.attributes;
  const f = (v: number) => (v - 50) / 50; // -0.6 .. +0.98
  const common = {
    accuracy: style.accuracy * (1 + 0.45 * f(a.accuracy)),
    // 1.0 s is the normal fall time; high control slows it (easier).
    meterFallTime: 1 + 0.35 * f(a.control),
  };
  if (state.release) {
    const base = physicalGame({ styleId: state.styleId, release: state.release });
    return {
      ...style,
      ...common,
      revRate: Math.round(base.revRate * (1 + 0.25 * releaseGrowth(a.revs))),
      speedRange: [base.speedRange[0], base.speedRange[1] + 2.5 * releaseGrowth(a.power)],
      axisTilt: base.axisTilt,
      defaultAim: { ...style.defaultAim, axisRotationDeg: base.axisRotationDeg },
    };
  }
  return {
    ...style,
    ...common,
    revRate: Math.round(style.revRate * (1 + 0.25 * f(a.revs))),
    speedRange: [style.speedRange[0], style.speedRange[1] + 2.5 * f(a.power)],
  };
}

/** Growth from a measured release: 0 at the starting attributes, up to +1.28 at the maximum. */
export function releaseGrowth(attribute: number): number {
  return (attribute - STARTING_ATTRIBUTES.revs) / 50;
}

// ---------------------------------------------------------------------------
// Opponents: generated bowlers whose games are simulated frame by frame from
// their average. Deterministic from a seed, so the server can reproduce them.
// ---------------------------------------------------------------------------

export interface Opponent {
  name: string;
  average: number;
}

const FIRST = [
  'Sam',
  'Alex',
  'Jordan',
  'Casey',
  'Riley',
  'Morgan',
  'Taylor',
  'Jamie',
  'Drew',
  'Pat',
  'Chris',
  'Robin',
  'Avery',
  'Quinn',
  'Reese',
  'Dana',
  'Frankie',
  'Jesse',
  'Lee',
  'Max',
];
const LAST = [
  'Rivera',
  'Chen',
  'Okafor',
  'Novak',
  'Haas',
  'Moreno',
  'Kowalski',
  'Bauer',
  'Lindqvist',
  'Patel',
  'Duffy',
  'Sato',
  'Brennan',
  'Varga',
  'Ortiz',
  'Keller',
  'Mbeki',
  'Larsen',
  'Rossi',
  'Walsh',
];

/**
 * Per-frame odds that produce a given average, roughly: strikes become more
 * likely and spares are made more often as the average rises. Calibrated in
 * test/career.test.ts so generated games average close to the target.
 */
function oddsFor(average: number) {
  // The raw curve runs ~3 pins high; shift to centre on the target.
  const t = Math.min(1, Math.max(0, (average - 103) / 140)); // 103 -> 0, 243 -> 1
  return {
    strike: 0.06 + 0.66 * t ** 1.25,
    spare: 0.3 + 0.62 * t,
    /** Mean pins on a first ball that isn't a strike. */
    firstBall: 6.4 + 2.6 * t,
  };
}

/** Bowls a whole game for an opponent of the given average. */
export function simulateGame(average: number, rand: () => number): PlayerGame {
  const g = newGame();
  const o = oddsFor(average);
  let guard = 0;
  while (!isGameComplete(g) && guard++ < 30) {
    const before = pinsForNextBall(g);
    let knock: number;
    if (before.length === 10) {
      if (rand() < o.strike) knock = 10;
      else knock = Math.max(0, Math.min(9, Math.round(o.firstBall + (rand() - 0.5) * 4)));
    } else {
      knock = rand() < o.spare ? before.length : Math.floor(rand() * before.length);
    }
    addRoll(g, before, before.slice(knock));
  }
  return g;
}

export function makeOpponents(seed: number, count: number, avgRange: [number, number]): Opponent[] {
  const rand = seededRandom(seed);
  const used = new Set<string>();
  const out: Opponent[] = [];
  while (out.length < count) {
    const name = `${FIRST[Math.floor(rand() * FIRST.length)]} ${LAST[Math.floor(rand() * LAST.length)]}`;
    if (used.has(name)) continue;
    used.add(name);
    out.push({ name, average: Math.round(avgRange[0] + rand() * (avgRange[1] - avgRange[0])) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export interface EventDef {
  id: string;
  tier: number;
  name: string;
  description: string;
  patternId: string;
  games: number;
  entryFee: number;
  /** Prize money for 1st, 2nd, ... place. */
  prizes: number[];
  field: number;
  opponentAverage: [number, number];
  /** Bowler level needed to enter. */
  minLevel: number;
  /** A major: after qualifying, the top five bowl a stepladder final for the places. */
  stepladder?: boolean;
}

export const TIERS = ['Local League', 'City Open', 'State Championship', 'Regional Tour', 'National Tour', 'PinAction Pro Tour'];

export const EVENTS: EventDef[] = [
  {
    id: 'league-night',
    tier: 0,
    name: 'Tuesday League Night',
    description: 'Three games on the house shot with the local league.',
    patternId: 'house-40',
    games: 3,
    entryFee: 0,
    prizes: [120, 70, 40],
    field: 7,
    opponentAverage: [120, 175],
    minLevel: 1,
  },
  {
    id: 'moonlight-doubles',
    tier: 0,
    name: 'Moonlight Bowl',
    description: 'A one-game sprint under the black lights.',
    patternId: 'house-40',
    games: 1,
    entryFee: 10,
    prizes: [80, 40],
    field: 9,
    opponentAverage: [110, 165],
    minLevel: 1,
  },
  {
    id: 'city-open',
    tier: 1,
    name: 'City Open',
    description: 'The best bowlers in town, three games on a fresh house shot.',
    patternId: 'house-40',
    games: 3,
    entryFee: 40,
    prizes: [400, 220, 120, 60],
    field: 15,
    opponentAverage: [160, 200],
    minLevel: 3,
  },
  {
    id: 'city-shootout',
    tier: 1,
    name: 'City Short-Oil Shootout',
    description: 'A short pattern that punishes too much hook.',
    patternId: 'short-33',
    games: 2,
    entryFee: 50,
    prizes: [450, 250, 120],
    field: 11,
    opponentAverage: [165, 205],
    minLevel: 4,
  },
  {
    id: 'state-champs',
    tier: 2,
    name: 'State Championships',
    description: 'Medium sport oil. Every frame counts.',
    patternId: 'medium-38',
    games: 4,
    entryFee: 120,
    prizes: [1500, 800, 450, 250, 120],
    field: 23,
    opponentAverage: [180, 215],
    minLevel: 7,
    stepladder: true,
  },
  {
    id: 'regional-long',
    tier: 3,
    name: 'Regional Long Oil Classic',
    description: 'Forty-five feet of oil: bring your strongest ball.',
    patternId: 'long-45',
    games: 4,
    entryFee: 250,
    prizes: [3200, 1800, 1000, 500, 250],
    field: 31,
    opponentAverage: [190, 225],
    minLevel: 11,
    stepladder: true,
  },
  {
    id: 'national-masters',
    tier: 4,
    name: 'National Masters',
    description: "Six games across sport patterns against the country's best.",
    patternId: 'medium-38',
    games: 6,
    entryFee: 600,
    prizes: [9000, 5000, 3000, 1500, 800, 400],
    field: 47,
    opponentAverage: [200, 232],
    minLevel: 16,
    stepladder: true,
  },
  {
    id: 'pro-tour-final',
    tier: 5,
    name: 'PinAction Pro Tour Final',
    description: 'The biggest stage. Eight games on a short sport pattern.',
    patternId: 'short-33',
    games: 8,
    entryFee: 1500,
    prizes: [30000, 15000, 8000, 4000, 2000, 1000],
    field: 63,
    opponentAverage: [210, 240],
    minLevel: 22,
    stepladder: true,
  },
];

export function getEvent(id: string): EventDef | undefined {
  return EVENTS.find((e) => e.id === id);
}

/** Can this career enter this event right now? Returns the reason if not. */
export function canEnter(state: CareerState, ev: EventDef): string | null {
  if (state.level < ev.minLevel) return `Reach level ${ev.minLevel} to enter`;
  if (state.money < ev.entryFee) return `Entry costs $${ev.entryFee}`;
  return null;
}

export interface Standing {
  name: string;
  isPlayer: boolean;
  games: number[];
  total: number;
}

/** Each opponent's game scores for an event entry. Deterministic from the entry's seed. */
export function opponentScores(ev: EventDef, seed: number): { opponent: Opponent; games: number[] }[] {
  const opponents = makeOpponents(seed, ev.field, ev.opponentAverage);
  return opponents.map((opponent, i) => {
    const rand = seededRandom(hashSeed(`${seed}:${i}`));
    return { opponent, games: Array.from({ length: ev.games }, () => totalScore(simulateGame(opponent.average, rand))) };
  });
}

/**
 * Standings after the player has bowled `playerGames` (possibly not all of
 * them yet): opponents are shown through the same number of games.
 */
export function standings(ev: EventDef, seed: number, playerName: string, playerGames: number[]): Standing[] {
  const n = playerGames.length;
  const rows: Standing[] = opponentScores(ev, seed).map(({ opponent, games }) => {
    const shown = games.slice(0, n);
    return { name: opponent.name, isPlayer: false, games: shown, total: shown.reduce((a, b) => a + b, 0) };
  });
  rows.push({ name: playerName, isPlayer: true, games: [...playerGames], total: playerGames.reduce((a, b) => a + b, 0) });
  // Ties go to the player (they bowled it live).
  return rows.sort((a, b) => b.total - a.total || Number(b.isPlayer) - Number(a.isPlayer));
}

export interface EventOutcome {
  place: number;
  field: number;
  prize: number;
  xp: number;
}

// ---------------------------------------------------------------------------
// Majors: a stepladder final for the top five qualifiers.
// ---------------------------------------------------------------------------

export const LADDER_SIZE = 5;

export interface LadderSide {
  name: string;
  /** Qualifying position (1 = top qualifier). */
  seed: number;
  isPlayer: boolean;
  /** The match score, once bowled (an opponent's shows once the player has bowled theirs). */
  score: number | null;
}

export interface LadderMatch {
  round: number;
  name: string;
  /** The climber (winner of the match before; seed 5 in match 1). */
  a: LadderSide | null;
  /** The seed waiting at this step. */
  b: LadderSide;
  winner: 'a' | 'b' | null;
}

export interface Ladder {
  matches: LadderMatch[];
  /** The player has a match to bowl now. */
  playerToBowl: boolean;
  /** Who the player meets next (when `playerToBowl`). */
  nextOpponent: string | null;
  /** Every match is decided. */
  done: boolean;
  /** The player's final place, once it is known (they lost, or the ladder is done). */
  playerPlace: number | null;
  /** The champion's name, when done. */
  champion: string | null;
}

/**
 * The stepladder after qualifying (`qualifying` = the player's qualifying
 * games, all bowled) and with the player's ladder games so far. Opponents'
 * ladder games are simulated from their averages, deterministically from
 * the entry seed. Ties go to the higher seed. Places: losing match 1 is 5th,
 * match 2 is 4th, then 3rd, the title match loser 2nd.
 *
 * Returns null if the player didn't make the top five (or the event isn't a
 * major).
 */
export function stepladderFinal(ev: EventDef, seed: number, qualifying: number[], ladderGames: number[]): Ladder | null {
  if (!ev.stepladder || qualifying.length !== ev.games) return null;
  const table = standings(ev, seed, 'You', qualifying);
  const averages = new Map(opponentScores(ev, seed).map(({ opponent }) => [opponent.name, opponent.average]));
  const top = table.slice(0, LADDER_SIZE);
  const playerSeed = top.findIndex((r) => r.isPlayer) + 1;
  if (!playerSeed) return null;
  const k = top.length;
  const rounds = k - 1;
  const sideOf = (s: number): LadderSide => ({ name: top[s - 1].name, seed: s, isPlayer: top[s - 1].isPlayer, score: null });
  const matches: LadderMatch[] = [];
  let climber: LadderSide | null = sideOf(k);
  let used = 0; // the player's ladder games used so far
  let playerToBowl = false;
  let nextOpponent: string | null = null;
  let playerPlace: number | null = null;
  for (let r = 1; r <= rounds; r++) {
    const b = sideOf(k - r);
    const name = r === rounds ? 'Title match' : `Match ${r}`;
    if (!climber) {
      matches.push({ round: r, name, a: null, b, winner: null });
      continue;
    }
    const a: LadderSide = { ...climber, score: null };
    const playerIn = a.isPlayer || b.isPlayer;
    const sim = (side: LadderSide) =>
      totalScore(
        simulateGame(averages.get(side.name) ?? ev.opponentAverage[0], seededRandom(hashSeed(`${seed}:ladder:${r}:${side.name}`))),
      );
    if (playerIn && used >= ladderGames.length) {
      // Waiting for the player to bowl this one.
      playerToBowl = true;
      nextOpponent = a.isPlayer ? b.name : a.name;
      matches.push({ round: r, name, a, b, winner: null });
      climber = null;
      continue;
    }
    for (const side of [a, b]) side.score = side.isPlayer ? ladderGames[used] : sim(side);
    if (playerIn) used++;
    const winner = a.score! > b.score! ? 'a' : a.score! < b.score! ? 'b' : a.seed < b.seed ? 'a' : 'b';
    matches.push({ round: r, name, a, b, winner });
    const loser = winner === 'a' ? b : a;
    if (loser.isPlayer) playerPlace = k - r + 1;
    climber = winner === 'a' ? a : b;
    if (r === rounds && climber.isPlayer) playerPlace = 1;
  }
  const done = matches.every((m) => m.winner);
  const last = matches[matches.length - 1];
  return {
    matches,
    playerToBowl,
    nextOpponent,
    done,
    playerPlace,
    champion: done ? (last.winner === 'a' ? last.a! : last.b).name : null,
  };
}

/** How many games the player can still bowl in this entry (qualifying, then any ladder matches). */
export function gamesStillToBowl(ev: EventDef, seed: number, games: number[]): number {
  if (games.length < ev.games) return ev.games - games.length;
  const ladder = stepladderFinal(ev, seed, games.slice(0, ev.games), games.slice(ev.games));
  return ladder?.playerToBowl ? 1 : 0;
}

/**
 * Final place, prize and bonus XP once the player has bowled everything:
 * the qualifying games, and in a major, their stepladder matches (if they
 * made the top five).
 */
export function eventOutcome(ev: EventDef, seed: number, playerGames: number[]): EventOutcome {
  if (playerGames.length < ev.games) throw new Error(`The event has ${ev.games} games`);
  const table = standings(ev, seed, 'You', playerGames.slice(0, ev.games));
  const ladder = stepladderFinal(ev, seed, playerGames.slice(0, ev.games), playerGames.slice(ev.games));
  if (ladder?.playerToBowl) throw new Error('The stepladder match is still to bowl');
  if (!ladder && playerGames.length !== ev.games) throw new Error(`The event has ${ev.games} games`);
  const place = ladder?.playerPlace ?? table.findIndex((r) => r.isPlayer) + 1;
  const prize = ev.prizes[place - 1] ?? 0;
  // Bonus XP for placing well, scaled by tier.
  const xp = Math.round((40 + ev.tier * 30) * (place === 1 ? 3 : place <= ev.prizes.length ? 1.6 : 1));
  return { place, field: table.length, prize, xp };
}

/** Applies a finished event to the career. */
export function applyEventOutcome(state: CareerState, ev: EventDef, o: EventOutcome): CareerState {
  return {
    ...state,
    money: state.money + o.prize,
    eventsPlayed: state.eventsPlayed + 1,
    eventsWon: state.eventsWon + (o.place === 1 ? 1 : 0),
    bestTier: Math.max(state.bestTier, ev.tier),
  };
}

/** The level each tier opens at (its first event). */
export function tierMinLevels(): number[] {
  return TIERS.map((_, t) => Math.min(...EVENTS.filter((e) => e.tier === t).map((e) => e.minLevel)));
}
