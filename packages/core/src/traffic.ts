import { BOARDS, boardToX } from './lane';
import { applyBreakdown, BREAKDOWN, FEET, type OilGrid } from './oil';
import { hashSeed, seededRandom } from './random';
import { FT } from './units';

/**
 * Lane traffic: the other bowlers on your pair, and everyone who bowled on it
 * before you.
 *
 * In an event nobody has a lane to themselves: 4 to 6 bowlers share a pair
 * (2 or 3 a lane), and when the field moves pairs you inherit the oil the
 * last group left. Simulating every one of those balls with the full physics
 * would take minutes, so each simulated bowler has a line (laydown,
 * breakpoint, into the pocket) and their balls wear the oil through the same
 * applyBreakdown as real ones. They miss a little, throw spare balls across
 * the lane, and move inside as the track dries, as real bowlers do.
 *
 * Everything comes from the seed with plain arithmetic, so the bowler's
 * device and the server get exactly the same oil.
 */
export interface LaneTraffic {
  seed: number;
  /** Bowlers on the pair, counting the ones in the game itself. */
  bowlers: number;
  /** Games bowled on the pair since it was oiled, before this one. */
  gamesBefore: number;
}

/** What a game's lanes have been through before its first ball, and who shares them. */
export interface LanePrep {
  traffic?: LaneTraffic;
  /**
   * The exact oil left by the bowler's previous game on this pair
   * (encodeOils). It replaces the wear from `traffic.gamesBefore`.
   */
  oil?: string;
}

/** Bowlers sharing a pair at an event: 2 or 3 a lane. */
export const MIN_PER_PAIR = 4;
export const MAX_PER_PAIR = 6;

/** 4 to 6 bowlers on the pair, fixed by the key (never more than the field). */
export function bowlersOnPair(key: string, field = Infinity): number {
  return Math.min(field, MIN_PER_PAIR + (hashSeed(`${key}:bowlers`) % (MAX_PER_PAIR - MIN_PER_PAIR + 1)));
}

export const PAIRS = 12;

/** The first (odd) lane of a pair, fixed by the key; `move` counts pairs moved along since. */
export function pairLane(key: string, move = 0): number {
  return 1 + 2 * ((hashSeed(`${key}:pair`) + move * 2) % PAIRS);
}

/**
 * Wear by simulated bowlers' balls. They pull more oil than BREAKDOWN's
 * single ball (which was set by one bowler's own games) so that a full pair
 * moves a benchmark shot on a house pattern about a board over three games,
 * and faster on short and sport patterns, without leaving any of them
 * unplayable (scripts/traffic.ts prints it). What they lay back down per ball
 * stays the same, so more bowlers means drier lanes, not more carry-down.
 * A tuning choice: nobody publishes oil moved per ball.
 */
const PULL = 1.5;
export const TRAFFIC_WEAR = { pickup: BREAKDOWN.pickup * PULL, deposit: BREAKDOWN.deposit / PULL, absorb: BREAKDOWN.absorb };

interface Line {
  leftHanded: boolean;
  laydown: number;
  /** Breakpoint, relative to where the pattern says it should be. */
  breakpointOffset: number;
  breakpointFt: number;
  /** How quickly they move inside as the lane changes (1 = typical). */
  moves: number;
  strike: number;
}

function lineOf(seed: number, bowler: number): Line {
  const r = seededRandom(hashSeed(`${seed}:line:${bowler}`));
  return {
    leftHanded: r() < 0.12,
    laydown: 12 + r() * 9,
    breakpointOffset: (r() - 0.5) * 4,
    breakpointFt: 1 + r() * 6,
    moves: 0.6 + r() * 0.8,
    strike: 0.35 + r() * 0.25,
  };
}

/** Balls bowled on a lane before a typical bowler has moved one board. */
const BALLS_PER_MOVE = 22;
const MAX_MOVE = 9;
const POCKET = 17.5;

/** Applies one simulated bowler's frame to a lane. `ballsOnLane` is roughly how much it has had. */
function bowlFrame(grid: OilGrid, line: Line, ballsOnLane: number, rand: () => number) {
  const lengthFt = grid.def.length ?? 40;
  const move = Math.min(MAX_MOVE, (ballsOnLane / BALLS_PER_MOVE) * line.moves);
  const wobble = () => rand() + rand() - 1; // -1..1, mostly near 0
  // Where the ball leaves the oil: about the pattern length less 31, moving in as the lane does.
  const breakpoint = Math.max(3, lengthFt - 31 + line.breakpointOffset) + move * 0.6 + wobble() * 2;
  const laydown = Math.min(33, line.laydown + move * 1.4 + wobble());
  const at = Math.min(54, lengthFt + line.breakpointFt);
  const finish = POCKET + wobble() * 2.5;
  roll(grid, line.leftHanded, (ft) => {
    if (ft <= at) return laydown + ((breakpoint - laydown) * ft) / at;
    const t = (ft - at) / (60 - at);
    return breakpoint + (finish - breakpoint) * (0.35 * t + 0.65 * t * t);
  });
  if (rand() < line.strike) return;
  // A spare ball: straight, from the far side of the lane, at whatever is left.
  const target = 4 + rand() * 32;
  const from = target < 20 ? 28 : 14;
  roll(grid, line.leftHanded, (ft) => from + ((target - from) * ft) / 60);
}

function roll(grid: OilGrid, leftHanded: boolean, boardAt: (ft: number) => number) {
  const track: { x: number; z: number }[] = [];
  for (let f = 0; f < FEET; f++) {
    const b = Math.min(BOARDS, Math.max(1, boardAt(f + 0.5)));
    track.push({ x: boardToX(leftHanded ? BOARDS + 1 - b : b), z: -(f + 0.5) * FT });
  }
  applyBreakdown(grid, track, TRAFFIC_WEAR);
}

/** Roughly the balls each lane of the pair has had after `games` full games (15 balls a game). */
const ballsPerLane = (t: LaneTraffic, games: number) => (games * t.bowlers * 15) / 2;

/**
 * Frame `frame` (0-9) of game `game` on the pair, bowled by bowlers
 * `from`..`t.bowlers - 1`. Bowler i bowls frame f on lane (f + i) % 2, the
 * same rotation as the match.
 */
export function wearFrame(oils: OilGrid[], t: LaneTraffic, game: number, frame: number, from = 0) {
  // Each game's group is different people (the field moves), so they have their own lines.
  const group = hashSeed(`${t.seed}:game:${game}`);
  for (let i = from; i < t.bowlers; i++) {
    const rand = seededRandom(hashSeed(`${group}:${i}:${frame}`));
    bowlFrame(oils[(frame + i) % oils.length], lineOf(group, i), ballsPerLane(t, game + frame / 10), rand);
  }
}

/** Every game bowled on the pair before this one. */
export function wearBefore(oils: OilGrid[], t: LaneTraffic) {
  for (let g = 0; g < t.gamesBefore; g++) for (let f = 0; f < 10; f++) wearFrame(oils, t, g, f);
}

/** The oil on a pair, exactly, as text (to carry it into the next game). */
export function encodeOils(oils: OilGrid[]): string {
  const all = new Float32Array(oils.length * FEET * BOARDS);
  oils.forEach((o, l) => o.units.forEach((row, f) => all.set(row, (l * FEET + f) * BOARDS)));
  const view = new DataView(new ArrayBuffer(all.length * 4));
  all.forEach((v, i) => view.setFloat32(i * 4, v, true));
  let s = '';
  for (let i = 0; i < view.byteLength; i++) s += String.fromCharCode(view.getUint8(i));
  return btoa(s);
}

/** Writes encoded oil onto the pair's lanes. Throws if it isn't for these lanes. */
export function decodeOils(text: string, oils: OilGrid[]) {
  const s = atob(text);
  if (s.length !== oils.length * FEET * BOARDS * 4) throw new Error('oil does not fit these lanes');
  const view = new DataView(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) view.setUint8(i, s.charCodeAt(i));
  oils.forEach((o, l) =>
    o.units.forEach((row, f) => {
      for (let b = 0; b < BOARDS; b++) row[b] = view.getFloat32(((l * FEET + f) * BOARDS + b) * 4, true);
    }),
  );
}
