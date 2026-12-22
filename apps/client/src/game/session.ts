import { signal } from '@preact/signals';
import {
  challengePlacements,
  challengeRack,
  cloneOilGrid,
  createOilGrid,
  FLAT,
  getOilPattern,
  laneConditions,
  getStyle,
  physicalGame,
  Match,
  maxChallengeScore,
  scoreChallenge,
  toShotRecord,
  type BowlerStyle,
  type ChallengeDef,
  type ShotRecord,
  type LanePrep,
  type Layout,
  type LaneTopography,
  type LaneSurface,
  LANE_SURFACES,
  type OilGrid,
  type PinPlacement,
  type PlayerSetup,
  type ShotAnalysis,
  type ShotResult,
  type ThrowParams,
  parseLook,
  type BowlerLook,
  type Footwear,
} from '@pinaction/core';
import { queue } from '../net/account';
import { api } from '../net/api';
import { saveLocalGame, type LocalGame } from '../net/localGame';
import { live, type LiveRoom, type LiveShot } from '../net/live';
import { celebrationFor, type Celebration } from './celebrations';

/** One ball in a bowler's bag: which ball, and how it is drilled and surfaced. */
export interface BagBall {
  ballId: string;
  layout?: Layout;
  grit?: number;
  /** Oil soaked into the cover (career balls wear). */
  soak?: number;
}

/** Physical game numbers that differ from the bowling style (career attributes). */
export type BowlerOverride = Pick<BowlerStyle, 'revRate' | 'speedRange' | 'accuracy' | 'axisTilt'> & { meterFallTime?: number };

/** A bowler as the client knows them. */
export type ClientPlayer = PlayerSetup & {
  /** This is the signed-in user (their stats count). */
  isMe?: boolean;
  /** Up to a few balls to switch between (strike ball, spare ball...). Defaults to [ballId]. */
  bag?: BagBall[];
  /** Career bowlers' attributes change their physical game. */
  bowler?: BowlerOverride;
  /** How they look on the approach (another player's, in live games). */
  look?: BowlerLook;
  /** Shoes and slide-foot setup (defaults to the device's, see settings). */
  footwear?: Footwear;
  /** The soles and heels they can switch to (career: what they own; otherwise every one the shoe takes). */
  shoeParts?: { soleIds: string[]; heelIds: string[] };
  /** Called when they change sole or heel (a career saves it to the career's shoes). */
  onFootwear?: (f: Footwear) => void;
};

/**
 * The physical numbers to throw with for a player: a career bowler's
 * attributes, else their own measured release, else their style's.
 */
export function bowlerFor(p: ClientPlayer): BowlerOverride & { meterFallTime: number; axisRotationDeg: number } {
  const s = getStyle(p.styleId);
  const g = physicalGame(p);
  const o = p.bowler;
  return {
    revRate: o?.revRate ?? g.revRate,
    speedRange: o?.speedRange ?? g.speedRange,
    accuracy: o?.accuracy ?? s.accuracy,
    axisTilt: o?.axisTilt ?? g.axisTilt,
    axisRotationDeg: g.axisRotationDeg,
    meterFallTime: o?.meterFallTime ?? 1,
  };
}

export function bagFor(p: ClientPlayer): BagBall[] {
  return p.bag?.length ? p.bag : [{ ballId: p.ballId }];
}

export interface ShotSummary {
  celebration: Celebration | null;
  gutter: boolean;
}

/**
 * What is being bowled: a game (frames, turns) or a challenge (a set of
 * drills). The controller does the physics and asks the session what to rack
 * and what a result means.
 */
export interface BowlSession {
  readonly kind: 'match' | 'challenge' | 'live';
  /** False while someone else (on another device) is bowling. */
  canBowl?(): boolean;
  readonly players: ClientPlayer[];
  readonly currentIndex: number;
  readonly oil: OilGrid;
  readonly topography: LaneTopography;
  readonly surface: LaneSurface;
  /** The lane number the next ball is on (0 = a flat practice lane). */
  readonly laneNumber?: number;
  readonly isOver: boolean;
  placementsForNextBall(): PinPlacement[];
  pinsForNextBall(): number[];
  record(result: ShotResult, thrown: ThrowParams | null): ShotSummary;
}

/** A game: frames, turns, saving on this device and uploading. */
export class MatchSession implements BowlSession {
  readonly kind = 'match';

  constructor(
    readonly match: Match,
    readonly players: ClientPlayer[],
    readonly local: LocalGame | null,
    /** The lane (with a pair, the first of the two). */
    readonly lane = 0,
  ) {}

  /** The lane the next ball is on: with a pair it alternates each frame (the server replays it there too). */
  get laneNumber() {
    return this.lane ? this.lane + this.match.laneIndex() : 0;
  }
  get topography() {
    return laneConditions(this.laneNumber).topography;
  }
  get surface() {
    return laneConditions(this.laneNumber).surface;
  }

  get currentIndex() {
    return this.match.current;
  }
  get oil() {
    return this.match.oil;
  }
  get isOver() {
    return this.match.isOver;
  }
  placementsForNextBall() {
    return this.match.placementsForNextBall();
  }
  pinsForNextBall() {
    return this.match.pinsForNextBall();
  }

  record(result: ShotResult, thrown: ThrowParams | null): ShotSummary {
    const record = toShotRecord(result);
    const outcome = this.match.recordShotRecord(record);
    this.persist(record, result.analysis, thrown);
    return { celebration: celebrationFor(outcome.events, outcome.streak, outcome.roll.pins), gutter: outcome.events.includes('gutter') };
  }

  /** Saves the ball on this device and queues it for the server. */
  private persist(record: ReturnType<typeof toShotRecord>, analysis: ShotAnalysis, thrown: ThrowParams | null) {
    const l = this.local;
    if (!l) return;
    l.records.push(record);
    if (l.synced) {
      queue.push({
        type: 'roll',
        localId: l.localId,
        body: { seq: l.records.length - 1, record, throw: thrown ?? undefined, analysis: { ...analysis } },
      });
    }
    // A finished game lives on in the server's history; nothing left to resume.
    saveLocalGame(this.match.isOver ? null : l);
  }
}

export interface ChallengeResult {
  score: number;
  max: number;
  /** Server response, when signed in. */
  saved?: { newBest: boolean; previousBest: number | null };
  error?: string;
}

/** Shown on the challenge HUD and results. */
export const challengeState = signal<{ def: ChallengeDef; ball: number; perBall: number[]; result: ChallengeResult | null } | null>(null);

/** A challenge: a fixed number of balls at set racks, scored on the server. */
export class ChallengeSession implements BowlSession {
  readonly kind = 'challenge';
  readonly topography = FLAT;
  readonly surface = LANE_SURFACES.synthetic;
  readonly oil: OilGrid;
  private standing: number[][] = [];

  constructor(
    readonly def: ChallengeDef,
    readonly players: ClientPlayer[],
    private submit: boolean,
  ) {
    this.oil = cloneOilGrid(createOilGrid(getOilPattern(def.patternId)));
    challengeState.value = { def, ball: 0, perBall: [], result: null };
  }

  get currentIndex() {
    return 0;
  }
  get isOver() {
    return this.standing.length >= this.def.balls;
  }
  placementsForNextBall() {
    return challengePlacements(this.def, this.standing.length);
  }
  pinsForNextBall() {
    return challengeRack(this.def, this.standing.length);
  }

  record(result: ShotResult): ShotSummary {
    this.standing.push([...result.standing]);
    const { perBall, total } = scoreChallenge(this.def, this.standing);
    const pts = perBall[perBall.length - 1];
    const result_: ChallengeResult | null = this.isOver ? { score: total, max: maxChallengeScore(this.def) } : null;
    challengeState.value = { def: this.def, ball: this.standing.length, perBall, result: result_ };
    if (this.isOver && this.submit) void this.send(total);
    const celebration: Celebration | null = pts
      ? {
          title: this.def.kind === 'strikes' ? (pts > 1 ? 'STREAK!' : 'STRIKE!') : this.def.kind === 'exact' ? 'BULLSEYE!' : 'CONVERTED!',
          tone: 'good',
          intensity: 0.4,
        }
      : { title: 'MISSED', tone: 'bad', intensity: 0 };
    return { celebration, gutter: result.analysis.gutter };
  }

  private async send(total: number) {
    const max = maxChallengeScore(this.def);
    try {
      const saved = await api.challengeAttempt(this.def.id, this.standing);
      challengeState.value = { ...challengeState.value!, result: { score: saved.score, max, saved } };
    } catch (err) {
      challengeState.value = { ...challengeState.value!, result: { score: total, max, error: (err as Error).message } };
    }
  }
}

/**
 * A live game: every bowler on their own device. The local copy of the match
 * follows the server's shots; this device bowls only on its own turns.
 */
export class LiveSession implements BowlSession {
  readonly kind = 'live';
  match: Match;
  private readonly patternId: string;
  /** Every ball applied so far, in order. */
  private records: ShotRecord[] = [];
  readonly players: ClientPlayer[];
  private readonly lane: number;
  private readonly options: { pair: boolean; prep?: LanePrep | null };
  readonly mySeat: number;
  /** Shots applied so far (the next shot's seq). */
  seq = 0;

  /** Watching a saved game again (nobody bowls). */
  replay = false;

  constructor(room: LiveRoom, history: LiveShot[], me: ClientPlayer, prep?: LanePrep | null) {
    this.mySeat = room.seats.findIndex((s) => s.isYou);
    this.players = room.seats.map((s, i) =>
      i === this.mySeat
        ? { ...me, name: s.name, styleId: s.styleId, hand: s.hand, isMe: true, bumpers: false }
        : {
            name: s.name,
            styleId: s.styleId,
            hand: s.hand,
            ballId: s.ballId,
            bumpers: false,
            look: s.look ? parseLook(s.look) : undefined,
          },
    );
    this.patternId = room.patternId;
    this.lane = room.lane;
    this.options = { pair: !!room.pair, prep };
    this.match = new Match(this.players, room.patternId, this.options);
    for (const shot of history) this.apply(shot);
  }

  get laneNumber() {
    return this.lane ? this.lane + this.match.laneIndex() : 0;
  }
  get topography() {
    return laneConditions(this.laneNumber).topography;
  }
  get surface() {
    return laneConditions(this.laneNumber).surface;
  }

  get currentIndex() {
    return this.match.current;
  }
  get oil() {
    return this.match.oil;
  }
  get isOver() {
    return this.match.isOver;
  }
  canBowl() {
    return !this.isOver && this.match.current === this.mySeat;
  }
  placementsForNextBall() {
    return this.match.placementsForNextBall();
  }
  pinsForNextBall() {
    return this.match.pinsForNextBall();
  }

  /** Applies a shot from the server (catch-up or another bowler's). */
  apply(shot: LiveShot): ShotSummary {
    if (shot.seq !== this.seq) return { celebration: null, gutter: false };
    const outcome = this.match.recordShotRecord(shot.record);
    this.records.push(shot.record);
    this.seq++;
    return { celebration: celebrationFor(outcome.events, outcome.streak, outcome.roll.pins), gutter: outcome.events.includes('gutter') };
  }

  /**
   * The server kept a different result for one of my balls than this device
   * showed: rebuild the game from that ball on. Any later balls come back
   * from the server as it saves them.
   */
  correct(shot: LiveShot) {
    if (shot.seq >= this.records.length) return;
    this.records = [...this.records.slice(0, shot.seq), shot.record];
    this.match = Match.restore(this.players, this.patternId, this.records, this.options);
    this.seq = this.records.length;
  }

  /** My own shot: apply it and send it to the server. */
  record(result: ShotResult, thrown: ThrowParams | null): ShotSummary {
    const record = toShotRecord(result);
    const seq = this.seq;
    const summary = this.apply({ seq, seat: this.mySeat, throw: thrown, record, analysis: result.analysis });
    if (thrown) live.shot(seq, thrown, record, result.analysis);
    return summary;
  }
}
