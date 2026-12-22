import { addRoll, isGameComplete, newGame, pinsForNextBall, totalScore, type PlayerGame } from './scoring';
import { getStyle, physicalGame, type BowlerStyle, type Release } from './bowler';
import { hashSeed, seededRandom } from './random';
import type { ActiveContract, ContractRecord } from './contracts';
import type { SeasonRecord, SeasonState } from './tours';
import type { Footwear } from './shoes';

export interface OwnedShoe {
  shoeId: string;
  soleIds: string[];
  heelIds: string[];
}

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
  // --- Tours and seasons (see tours.ts); filled in by normaliseCareer.
  /** Seeds the season fields and rivals. */
  careerSeed?: number;
  age?: number;
  /** The age was chosen (careers from before ages can set it once). */
  ageSet?: boolean;
  season?: SeasonState;
  /** Seasons played on each tour (a first season counts for Rookie of the Year). */
  tourSeasons?: Partial<Record<TourId, number>>;
  /** Titles won on each tour. */
  titles?: Partial<Record<TourId, number>>;
  majors?: number;
  /** Earned a national tour card (top 3 regional, or the Regional Players Invitational). */
  nationalCard?: boolean;
  seasonHistory?: SeasonRecord[];
  /** Sponsor's staff credit: spends on their balls in the pro shop. */
  staffCredit?: number;
  /** Shoes owned (with the soles and heels for each) and what's on now. */
  shoes?: { owned: OwnedShoe[]; wearing: Footwear };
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

/** An event's field: `count` of the tour's bowlers, chosen by the event's seed. */
export function drawField(rivals: Opponent[], count: number, seed: number): Opponent[] {
  const rand = seededRandom(hashSeed(`field:${seed}`));
  const pool = [...rivals];
  const out: Opponent[] = [];
  while (out.length < count && pool.length) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
  return out;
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
// Events: the season calendar, on four tours (see tours.ts).
// ---------------------------------------------------------------------------

export type TourId = 'amateur' | 'regional' | 'national' | 'senior';

/** How a stepladder final is shown, for sponsors' incentives (biggest first). */
export type Broadcast = 'network' | 'affiliate' | 'livestream';

export interface EventDef {
  id: string;
  /** Difficulty 0 (league night) to 5 (the biggest stages). */
  tier: number;
  tour: TourId;
  /** The week of the season it is held (league night: every week). */
  week: number | 'weekly';
  name: string;
  description: string;
  /** Where (shown on the schedule). */
  place?: string;
  /** Regional tour: which region. */
  region?: string;
  patternId: string;
  games: number;
  entryFee: number;
  /** Prize money for 1st, 2nd, ... place. */
  prizes: number[];
  field: number;
  opponentAverage: [number, number];
  /** Bowler level needed to enter. */
  minLevel: number;
  /** After qualifying, the top five bowl a stepladder final for the places. */
  stepladder?: boolean;
  /** A major championship. */
  major?: boolean;
  /** Stepladder finals on TV or streamed (sponsors pay incentives for these). */
  broadcast?: Broadcast;
  /** Counts for the tour's season points (Player of the Year). */
  points?: boolean;
  /** Only for bowlers who qualified (see tours.ts qualifies). */
  invitational?: 'regional-finale' | 'champions';
}

export const TIERS = ['Local League', 'City Open', 'State Championship', 'Regional Tour', 'National Tour', 'PinAction Pro Tour'];

const AM: [number, number] = [120, 175];
const REG: [number, number] = [190, 226];
const NAT: [number, number] = [205, 238];
const SEN: [number, number] = [190, 226];

const regional = (id: string, week: number, region: string, place: string, patternId: string): EventDef => ({
  id,
  tier: 3,
  tour: 'regional',
  week,
  name: `${region} Regional`,
  description: `A regional tour stop in ${place}: three games, top of the field takes the title.`,
  place,
  region,
  patternId,
  games: 3,
  entryFee: 150,
  prizes: [2000, 1100, 700, 450, 300, 200],
  field: 31,
  opponentAverage: REG,
  minLevel: 6,
  points: true,
});

const nationalStop = (
  id: string,
  week: number,
  name: string,
  place: string,
  patternId: string,
  broadcast: Broadcast = 'affiliate',
): EventDef => ({
  id,
  tier: 4,
  tour: 'national',
  week,
  name,
  description: `A national tour stop in ${place}: qualifying, then a TV stepladder final for the top five.`,
  place,
  patternId,
  games: 5,
  entryFee: 700,
  prizes: [15000, 9000, 6000, 4500, 3500, 2500, 2000, 1500],
  field: 63,
  opponentAverage: NAT,
  minLevel: 14,
  stepladder: true,
  broadcast,
  points: true,
});

const seniorStop = (id: string, week: number, name: string, place: string, patternId: string): EventDef => ({
  id,
  tier: 3,
  tour: 'senior',
  week,
  name,
  description: `A senior tour stop in ${place} (50 and over): qualifying, then a streamed stepladder final.`,
  place,
  patternId,
  games: 4,
  entryFee: 250,
  prizes: [5000, 3000, 2000, 1500, 1000, 700],
  field: 47,
  opponentAverage: SEN,
  minLevel: 6,
  stepladder: true,
  broadcast: 'livestream',
  points: true,
});

export const EVENTS: EventDef[] = [
  // --- Amateur tour: league night every week, and the local and state events.
  {
    id: 'league-night',
    tier: 0,
    tour: 'amateur',
    week: 'weekly',
    name: 'Tuesday League Night',
    description: 'Three games on the house shot with the local league, every week.',
    patternId: 'house-40',
    games: 3,
    entryFee: 0,
    prizes: [120, 70, 40],
    field: 7,
    opponentAverage: AM,
    minLevel: 1,
  },
  {
    id: 'moonlight-doubles',
    tier: 0,
    tour: 'amateur',
    week: 2,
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
    tour: 'amateur',
    week: 4,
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
    tour: 'amateur',
    week: 7,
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
    tour: 'amateur',
    week: 10,
    name: 'State Championships',
    description: 'Medium sport oil. Every frame counts, and the top five bowl a stepladder final.',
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
    id: 'amateur-nationals',
    tier: 2,
    tour: 'amateur',
    week: 13,
    name: 'National Amateur Championships',
    description: "The country's best amateurs on a sport pattern; a streamed stepladder final.",
    patternId: 'kegel-abbey-road',
    games: 4,
    entryFee: 150,
    prizes: [2500, 1400, 800, 500, 300],
    field: 47,
    opponentAverage: [185, 220],
    minLevel: 5,
    stepladder: true,
    broadcast: 'livestream',
  },

  // --- Regional tour: stops around the country, then the Players Invitational for the best of the season.
  regional('reg-midwest-lockport', 2, 'Midwest', 'Lockport, IL', 'medium-38'),
  regional('reg-west-ventura', 4, 'West', 'Ventura, CA', 'house-40'),
  regional('reg-central-bluffton', 5, 'Central', 'Bluffton, IN', 'medium-38'),
  regional('reg-east-bethlehem', 7, 'East', 'Bethlehem, PA', 'short-33'),
  { ...regional('regional-long', 8, 'South', 'Raleigh, NC', 'long-45'), name: 'South Regional Long Oil Classic' },
  regional('reg-southwest-lubbock', 10, 'Southwest', 'Lubbock, TX', 'pba-viper'),
  regional('reg-northwest-lakewood', 11, 'Northwest', 'Lakewood, WA', 'medium-38'),
  regional('reg-west-vegas', 12, 'West', 'Las Vegas, NV', 'pba-wolf'),
  regional('reg-midwest-stcharles', 14, 'Midwest', 'St. Charles, MO', 'house-40'),
  {
    id: 'regional-invitational',
    tier: 3,
    tour: 'regional',
    week: 16,
    name: 'Regional Players Invitational',
    description: "The season's best regional bowlers (a regional title, or the top 16 in points) in Reno; a streamed stepladder final.",
    place: 'Reno, NV',
    patternId: 'pba-bear',
    games: 5,
    entryFee: 200,
    prizes: [6000, 3500, 2200, 1500, 1000, 600],
    field: 39,
    opponentAverage: [200, 230],
    minLevel: 6,
    stepladder: true,
    broadcast: 'livestream',
    points: true,
    invitational: 'regional-finale',
  },

  // --- National tour: stops, the World Series patterns and the majors, every one with a TV stepladder final.
  {
    ...nationalStop('nat-players-championship', 1, 'Players Championship', 'Arlington, TX', 'pba-earl-anthony', 'network'),
    major: true,
    games: 6,
    entryFee: 1000,
    prizes: [40000, 20000, 12000, 8000, 6000, 4000, 3000, 2500],
    field: 79,
  },
  nationalStop('nat-missouri-classic', 3, 'Missouri Classic', 'St. Peters, MO', 'medium-38'),
  {
    ...nationalStop('nat-national-open', 4, 'National Open', 'Indianapolis, IN', 'long-45', 'network'),
    major: true,
    games: 6,
    entryFee: 1000,
    prizes: [50000, 25000, 15000, 10000, 7000, 5000, 3500, 2500],
    field: 79,
  },
  nationalStop('nat-illinois-classic', 5, 'Illinois Classic', 'Decatur, IL', 'pba-dragon'),
  {
    ...nationalStop('national-masters', 6, 'Masters', 'Allen Park, MI', 'medium-38', 'network'),
    major: true,
    games: 6,
    entryFee: 1000,
    prizes: [40000, 20000, 12000, 8000, 6000, 4000, 3000, 2500],
    field: 79,
  },
  nationalStop('nat-ohio-classic', 7, 'Ohio Classic', 'Columbus, OH', 'pba-wolf'),
  nationalStop('nat-new-york-classic', 8, 'New York Classic', 'Rochester, NY', 'pba-bear'),
  {
    ...nationalStop('nat-tournament-of-champions', 9, 'Tournament of Champions', 'Fairlawn, OH', 'pba-viper', 'network'),
    description: 'Only national title winners (or the top 8 in this season\u2019s points) get in. A major with a TV stepladder final.',
    major: true,
    games: 6,
    entryFee: 1000,
    prizes: [60000, 30000, 18000, 12000, 8000, 5000],
    field: 39,
    invitational: 'champions',
  },
  nationalStop('nat-ws-cheetah', 10, 'World Series: Cheetah', 'Brooklyn Park, MN', 'pba-cheetah', 'livestream'),
  nationalStop('nat-ws-chameleon', 11, 'World Series: Chameleon', 'Brooklyn Park, MN', 'pba-chameleon', 'livestream'),
  nationalStop('nat-ws-scorpion', 12, 'World Series: Scorpion', 'Allen Park, MI', 'pba-scorpion', 'livestream'),
  nationalStop('nat-ws-shark', 13, 'World Series: Shark', 'Allen Park, MI', 'pba-shark', 'livestream'),
  {
    ...nationalStop('pro-tour-final', 14, 'World Championship', 'Allen Park, MI', 'short-33', 'network'),
    description: 'The last major of the season: the biggest stage, eight games of qualifying and a TV stepladder final.',
    major: true,
    tier: 5,
    games: 8,
    entryFee: 1500,
    prizes: [60000, 30000, 18000, 12000, 8000, 5000, 3000, 2000],
    field: 79,
  },
  nationalStop('nat-keystone-open', 15, 'Keystone Open', 'Sinking Spring, PA', 'pba-chameleon'),

  // --- Senior tour (50 and over).
  seniorStop('sen-gateway', 3, 'Senior Gateway Classic', 'Belleville, IL', 'house-40'),
  seniorStop('sen-lakeside', 6, 'Senior Lakeside Open', 'Lakeland, FL', 'medium-38'),
  seniorStop('sen-mountain', 9, 'Senior Mountain Classic', 'Henderson, NV', 'pba-bear'),
  seniorStop('sen-river', 12, 'Senior River City Open', 'Davenport, IA', 'pba-wolf'),
  {
    ...seniorStop('sen-championship', 15, 'Senior Championship', 'Columbus, OH', 'long-45'),
    description: 'The senior major: five games of qualifying, then a TV stepladder final.',
    major: true,
    games: 5,
    entryFee: 400,
    prizes: [15000, 8000, 5000, 3500, 2500, 1500],
    broadcast: 'affiliate',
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

/** Each opponent's games for an event entry, frame by frame. Deterministic from the entry's seed. */
export function opponentGames(ev: EventDef, seed: number, rivals?: Opponent[]): { opponent: Opponent; games: PlayerGame[] }[] {
  // A tour event draws its field from the tour's bowlers this season (the same names week after week).
  const opponents = rivals ? drawField(rivals, ev.field, seed) : makeOpponents(seed, ev.field, ev.opponentAverage);
  return opponents.map((opponent, i) => {
    const rand = seededRandom(hashSeed(`${seed}:${i}`));
    return { opponent, games: Array.from({ length: ev.games }, () => simulateGame(opponent.average, rand)) };
  });
}

/** Each opponent's game scores for an event entry. */
export function opponentScores(ev: EventDef, seed: number, rivals?: Opponent[]): { opponent: Opponent; games: number[] }[] {
  return opponentGames(ev, seed, rivals).map(({ opponent, games }) => ({ opponent, games: games.map(totalScore) }));
}

/** An opponent's game in round `round` (1 = the first match) of an event's stepladder. */
export function ladderOpponentGame(seed: number, round: number, name: string, average: number): PlayerGame {
  return simulateGame(average, seededRandom(hashSeed(`${seed}:ladder:${round}:${name}`)));
}

/**
 * Standings after the player has bowled `playerGames` (possibly not all of
 * them yet): opponents are shown through the same number of games.
 */
export function standings(ev: EventDef, seed: number, playerName: string, playerGames: number[], rivals?: Opponent[]): Standing[] {
  const n = playerGames.length;
  const rows: Standing[] = opponentScores(ev, seed, rivals).map(({ opponent, games }) => {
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
export function stepladderFinal(
  ev: EventDef,
  seed: number,
  qualifying: number[],
  ladderGames: number[],
  rivals?: Opponent[],
): Ladder | null {
  if (!ev.stepladder || qualifying.length !== ev.games) return null;
  const table = standings(ev, seed, 'You', qualifying, rivals);
  const averages = new Map(opponentScores(ev, seed, rivals).map(({ opponent }) => [opponent.name, opponent.average]));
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
    const sim = (side: LadderSide) => totalScore(ladderOpponentGame(seed, r, side.name, averages.get(side.name) ?? ev.opponentAverage[0]));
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
export function gamesStillToBowl(ev: EventDef, seed: number, games: number[], rivals?: Opponent[]): number {
  if (games.length < ev.games) return ev.games - games.length;
  const ladder = stepladderFinal(ev, seed, games.slice(0, ev.games), games.slice(ev.games), rivals);
  return ladder?.playerToBowl ? 1 : 0;
}

/**
 * Final place, prize and bonus XP once the player has bowled everything:
 * the qualifying games, and in a major, their stepladder matches (if they
 * made the top five).
 */
export function eventOutcome(ev: EventDef, seed: number, playerGames: number[], rivals?: Opponent[]): EventOutcome {
  if (playerGames.length < ev.games) throw new Error(`The event has ${ev.games} games`);
  const table = standings(ev, seed, 'You', playerGames.slice(0, ev.games), rivals);
  const ladder = stepladderFinal(ev, seed, playerGames.slice(0, ev.games), playerGames.slice(ev.games), rivals);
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
