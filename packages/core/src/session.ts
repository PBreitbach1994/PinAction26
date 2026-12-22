import { getBall } from './balls';
import { getStyle, type Hand, type Release } from './bowler';
import { applyBreakdown, cloneOilGrid, createOilGrid, FEET, getOilPattern, type OilGrid } from './oil';
import { FT } from './units';
import {
  addRoll,
  currentFrameIndex,
  framesDone,
  isGameComplete,
  newGame,
  pinsForNextBall,
  strikeStreak,
  type PlayerGame,
  type Roll,
} from './scoring';
import { decodeOils, wearBefore, wearFrame, type LanePrep } from './traffic';
import { LaneSim, type PinPlacement, type ShotResult } from './sim';

export interface PlayerSetup {
  name: string;
  styleId: string;
  hand: Hand;
  ballId: string;
  bumpers: boolean;
  /** The bowler's own measured release (speed, revs, tilt, rotation), if entered. */
  release?: Release | null;
}

export interface PlayerState {
  setup: PlayerSetup;
  game: PlayerGame;
}

/**
 * Everything about a ball that the match needs, in a compact form that can be
 * saved and sent to the server. Live play and restoring a saved game both go
 * through this, so a restored match is identical to the live one (oil wear
 * included).
 */
export interface ShotRecord {
  /** Pins (1-10) still standing after the ball. */
  standing: number[];
  /** Where the standing pins ended up (respotted there for the next ball). */
  placements: { num: number; x: number; z: number }[];
  gutter: boolean;
  /** Ball track: the first point in each foot of the lane, in metres (rounded). */
  track: { x: number; z: number }[];
}

const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

/**
 * Compacts a simulation result. The oil breakdown only looks at the first
 * point in each foot of the lane, so keeping exactly those points keeps the
 * wear the same while shrinking ~700 points to at most 60.
 */
export function toShotRecord(result: ShotResult): ShotRecord {
  const track: { x: number; z: number }[] = [];
  let lastFoot = -1;
  for (const p of result.path) {
    const foot = Math.floor(-p.z / FT);
    if (foot < 0 || foot >= FEET || foot === lastFoot) continue;
    lastFoot = foot;
    track.push({ x: round4(p.x), z: round4(p.z) });
  }
  return {
    standing: [...result.standing],
    placements: result.placements.map((p) => ({ num: p.num, x: round4(p.x), z: round4(p.z) })),
    gutter: result.analysis.gutter,
    track,
  };
}

/** Throws if a record isn't a legal follow-on to the pins that were standing. */
export function validateShotRecord(record: ShotRecord, standingBefore: number[]): void {
  const after = new Set(record.standing);
  if (after.size !== record.standing.length) throw new Error('standing pins repeat');
  for (const p of record.standing) {
    if (!Number.isInteger(p) || p < 1 || p > 10) throw new Error(`invalid pin ${p}`);
    if (!standingBefore.includes(p)) throw new Error(`pin ${p} was not standing before the ball`);
  }
  const placed = record.placements.map((p) => p.num).sort((a, b) => a - b);
  const expected = [...record.standing].sort((a, b) => a - b);
  if (placed.join() !== expected.join()) throw new Error('placements must match the standing pins');
  for (const p of [...record.placements, ...record.track]) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z) || Math.abs(p.x) > 2 || p.z > 1 || p.z < -25)
      throw new Error('position out of range');
  }
  if (record.track.length > FEET) throw new Error('track too long');
}

/** Things worth celebrating (or groaning about) after a ball. */
export type ShotEvent =
  'strike' | 'double' | 'turkey' | 'hambone' | 'bagger' | 'perfect' | 'spare' | 'split' | 'split-converted' | 'gutter' | 'miss';

export interface ShotOutcome {
  playerIndex: number;
  frameIndex: number;
  roll: Roll;
  events: ShotEvent[];
  /** Consecutive strikes after this ball. */
  streak: number;
  /** The player's turn is over (frame complete). */
  turnOver: boolean;
  /** Every player has finished. */
  matchOver: boolean;
}

/**
 * A match on one lane: players taking turns, the pins between balls and the
 * oil wearing down as the session goes on. Pure game logic, no rendering.
 */
export interface MatchOptions {
  /**
   * Bowl on a pair of lanes, alternating each frame as in league play: each
   * lane has its own oil (and wears on its own). Bowler i bowls frame f on
   * lane (f + i) % 2 of the pair, so alternate bowlers start on opposite lanes.
   */
  pair?: boolean;
  /** What the lanes have been through already, and the other bowlers sharing them (events). */
  prep?: LanePrep | null;
}

/** Wear waiting to be put on the lanes: a ball of ours, or the other bowlers' next frame. */
type Wear = { lane: number; track: ShotRecord['track'] } | { othersFrame: number };

export class Match {
  readonly players: PlayerState[];
  readonly patternId: string;
  readonly pair: boolean;
  private readonly lanes: OilGrid[];
  private readonly prep: LanePrep | null;
  /**
   * Wear not applied yet. Oil is only worked out when someone looks at it, so
   * rebuilding a game just for its scores (history, honors) costs nothing.
   */
  private wear: Wear[] = [];
  private prepared = false;
  /** Frames the other bowlers on the pair have finished. */
  private othersFrames = 0;
  current = 0;
  /** Where the standing pins are before the next ball. */
  private leftovers: PinPlacement[] | null = null;

  constructor(setups: PlayerSetup[], patternId: string, opts: MatchOptions = {}) {
    if (setups.length < 1 || setups.length > 8) throw new Error('A match needs 1 to 8 players');
    this.players = setups.map((setup) => ({ setup, game: newGame() }));
    this.patternId = patternId;
    this.pair = !!opts.pair;
    const fresh = createOilGrid(getOilPattern(patternId));
    this.lanes = this.pair ? [fresh, cloneOilGrid(fresh)] : [fresh];
    this.prep = opts.prep ?? null;
  }

  /** The other bowlers sharing the lanes (events). */
  get traffic() {
    return this.prep?.traffic;
  }

  /** Each lane's oil now: one lane, or the two lanes of a pair. */
  get oils(): OilGrid[] {
    const traffic = this.prep?.traffic;
    if (!this.prepared) {
      this.prepared = true;
      if (this.prep?.oil) decodeOils(this.prep.oil, this.lanes);
      else if (traffic) wearBefore(this.lanes, traffic);
    }
    for (const w of this.wear) {
      if ('track' in w) applyBreakdown(this.lanes[w.lane], w.track);
      else if (traffic) wearFrame(this.lanes, traffic, traffic.gamesBefore, w.othersFrame, this.players.length);
    }
    this.wear = [];
    return this.lanes;
  }

  /** Which lane of the pair the next ball is on (0 = the first lane; always 0 without a pair). */
  laneIndex(): number {
    if (!this.pair || this.isOver) return 0;
    return (currentFrameIndex(this.currentPlayer.game) + this.current) % 2;
  }

  /** The oil on the lane the next ball is bowled on. */
  get oil(): OilGrid {
    return this.oils[this.laneIndex()];
  }

  get currentPlayer(): PlayerState {
    return this.players[this.current];
  }

  get isOver(): boolean {
    return this.players.every((p) => isGameComplete(p.game));
  }

  /** Pin numbers standing for the next ball. */
  pinsForNextBall(): number[] {
    return pinsForNextBall(this.currentPlayer.game);
  }

  /** Where to stand the pins for the next ball. */
  placementsForNextBall(): PinPlacement[] {
    const pins = this.pinsForNextBall();
    if (pins.length === 10 || !this.leftovers) {
      const full = LaneSim.fullRack();
      return full.filter((p) => pins.includes(p.num));
    }
    return this.leftovers.filter((p) => pins.includes(p.num));
  }

  /** Records the result of a shot from the simulation and moves the game on. */
  /** Records a ball straight from the simulation. */
  recordShot(result: ShotResult): ShotOutcome {
    return this.recordShotRecord(toShotRecord(result));
  }

  /** Records a ball from its compact record (live play, restore and server validation). */
  recordShotRecord(result: ShotRecord): ShotOutcome {
    if (this.isOver) throw new Error('The match is over');
    validateShotRecord(result, this.pinsForNextBall());
    const player = this.currentPlayer;
    const before = this.pinsForNextBall();
    const fresh = before.length === 10;
    const frameIndex = currentFrameIndex(player.game);
    const frameBefore = player.game.frames[frameIndex];
    const prevRoll = frameBefore?.rolls[frameBefore.rolls.length - 1];

    const lane = this.laneIndex();
    const roll = addRoll(player.game, before, result.standing, result.gutter);
    this.wear.push({ lane, track: result.track });

    const events: ShotEvent[] = [];
    const streak = strikeStreak(player.game);
    if (fresh && roll.pins === 10) {
      events.push('strike');
      if (streak === 12) events.push('perfect');
      else if (streak === 2) events.push('double');
      else if (streak === 3) events.push('turkey');
      else if (streak === 4) events.push('hambone');
      else if (streak >= 5) events.push('bagger');
    } else if (!fresh && roll.standing.length === 0) {
      events.push('spare');
      if (prevRoll?.split) events.push('split-converted');
    } else {
      if (roll.split) events.push('split');
      if (roll.gutter) events.push('gutter');
      else if (roll.pins === 0) events.push('miss');
    }

    const frameNow = currentFrameIndex(player.game);
    const turnOver = frameNow !== frameIndex;
    this.leftovers = turnOver ? null : result.placements;
    if (turnOver) {
      this.advanceTurn();
      // Once everyone here has bowled the frame, the others on the pair bowl theirs.
      const done = Math.min(...this.players.map((p) => framesDone(p.game)));
      while (this.othersFrames < done) this.wear.push({ othersFrame: this.othersFrames++ });
    }

    return { playerIndex: this.players.indexOf(player), frameIndex, roll, events, streak, turnOver, matchOver: this.isOver };
  }

  private advanceTurn() {
    if (this.isOver) return;
    // Next player who still has frames to bowl.
    for (let i = 1; i <= this.players.length; i++) {
      const next = (this.current + i) % this.players.length;
      if (!isGameComplete(this.players[next].game)) {
        this.current = next;
        return;
      }
    }
  }

  /** Rebuilds a match from its saved balls, in order. */
  static restore(setups: PlayerSetup[], patternId: string, records: ShotRecord[], opts: MatchOptions = {}): Match {
    const m = new Match(setups, patternId, opts);
    for (const r of records) m.recordShotRecord(r);
    return m;
  }

  /** Who bowls next and at which frame (both 0-based), or null when the match is over. */
  nextBall(): { playerIndex: number; frameIndex: number } | null {
    if (this.isOver) return null;
    return { playerIndex: this.current, frameIndex: currentFrameIndex(this.currentPlayer.game) };
  }

  /** Style and ball objects for the current player. */
  currentEquipment() {
    const s = this.currentPlayer.setup;
    return { style: getStyle(s.styleId), ball: getBall(s.ballId) };
  }
}
