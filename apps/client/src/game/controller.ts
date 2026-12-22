import { batch, effect, signal } from '@preact/signals';
import {
  BOARDS,
  createOilGrid,
  framesDone,
  FLAT,
  getOilPattern,
  getStyle,
  HALF_WIDTH,
  handBoardToX,
  LaneSim,
  Match,
  powerToSpeed,
  releaseQuality,
  releaseVariation,
  getBall,
  sparePlan,
  physicalGame,
  type Release,
  type TestDriveBall,
  SIM_DT,
  TimingMeter,
  type Aim,
  type ChallengeDef,
  type Rapier,
  type OilGrid,
  type ReleaseQuality,
  type ShotAnalysis,
  type ThrowParams,
} from '@pinaction/core';
import type { LaneScene } from '../render/laneScene';
import { sound } from '../audio';
import { settings, updateSettings } from '../settings';
import type { Celebration } from './celebrations';
import { Coach, coachRequest, type CoachReply } from './coach';
import { newLocalId, saveLocalGame, type LocalGame } from '../net/localGame';
import { corrections, queue, saving } from '../net/account';
import { api } from '../net/api';
import type { GameDetail, GameField, Replay } from '../net/api';
import {
  bagFor,
  bowlerFor,
  ChallengeSession,
  LiveSession,
  MatchSession,
  type BagBall,
  type BowlSession,
  type ClientPlayer,
} from './session';
import { swingPose } from '../render/bowler';
import { DEFAULT_LOOK, JERSEY_COLOURS, type BowlerLook } from '@pinaction/core';
import { approachFor, footwork, getShoe, HOUSE_SHOES, parseFootwear, type Approach, type Footwear, type Footwork } from '@pinaction/core';
import type { LiveRoom, LiveShot } from '../net/live';

export type { ClientPlayer, BagBall } from './session';

export type Phase = 'aiming' | 'waiting' | 'swinging' | 'rolling' | 'result' | 'over';

export interface LastShot {
  analysis: ShotAnalysis;
  release: ReleaseQuality;
  pinsDown: number;
  power: number;
}

/** UI-facing state. Components read these signals; only the controller writes them. */
export const game = {
  phase: signal<Phase>('aiming'),
  /** Bumped whenever the session changes, so the scoreboard re-renders. */
  version: signal(0),
  aim: signal<Aim>({ laydownBoard: 14, targetBoard: 9, axisRotationDeg: 45 }),
  /** Which ball in the current player's bag is selected. */
  bagIndex: signal(0),
  /** The swing meter; `speedMph` is the release speed the current power gives. */
  meter: signal({ phase: 'idle' as TimingMeter['phase'], position: 0, power: 0, speedMph: 0 }),
  lastShot: signal<LastShot | null>(null),
  celebration: signal<(Celebration & { id: number }) | null>(null),
  coach: signal<string | null>(null),
  /** A message for the player that isn't about one shot (e.g. the server corrected a result). */
  notice: signal<string | null>(null),
  coaching: signal(false),
  /** Who you're up against in this game (events, duels, leagues, tournaments), as far as you have bowled. */
  field: signal<GameField | null>(null),
  /** Today's approaches, and how the current bowler's slide goes on them. */
  footing: signal<{ approach: Approach; footwear: Footwear; work: Footwork } | null>(null),
};

const RESULT_PAUSE = 2.6; // seconds to show the result before the next ball
/**
 * Slow devices: each frame may advance the physics by up to 0.25 s (60 fixed
 * steps), so a device drawing only a few frames a second still plays close to
 * real time. Physics always runs in fixed SIM_DT steps, so results don't depend
 * on the frame rate.
 */
const MAX_FRAME_DT = 0.25;
const MAX_STEPS_PER_FRAME = 60;

/**
 * Runs whatever is being bowled (a game or a challenge): owns the LaneSim
 * (physics) and drives the LaneScene (graphics) each frame; the session owns
 * the rules and saving.
 */
/** The game controller, for screens outside the game (e.g. the pro shop's test drive). */
export const controllerRef: { current: GameController | null } = { current: null };

export class GameController {
  session: BowlSession | null = null;
  private sim: LaneSim;
  private meter = new TimingMeter();
  private coach: Coach | null = null;
  /**
   * Each player's aim on each lane of the pair (see `slot`): the two lanes
   * play differently, so moving on one leaves the other alone.
   */
  private aims: (Aim | undefined)[] = [];
  private bagIndex: number[] = [];
  /** Each player's last strike stance on each lane (aim and ball on a full rack), to go back to after a spare. */
  private strikeStance: ({ aim: Aim; ball: number } | undefined)[] = [];
  /** Where the spare coach moved a player's feet on each lane, if they haven't moved since. */
  private spareMove: (number | undefined)[] = [];
  /** The spare ball the coach switched each player to. */
  private spareBall: (number | undefined)[] = [];
  private accumulator = 0;
  private resultTimer = 0;
  private fastForward = false;
  private pendingThrow: { params: ThrowParams; release: ReleaseQuality; power: number } | null = null;
  private celebrationId = 0;

  constructor(
    private R: Rapier,
    private scene: LaneScene,
  ) {
    this.sim = new LaneSim(R, createOilGrid(getOilPattern('house-40')));
    controllerRef.current = this;
    this.sim.onImpact = (_kind, strength) => sound.clack(strength);
    // When the server corrects a ball of the current game, reload it (between balls).
    effect(() => {
      void corrections.value;
      void saving.value;
      this.resyncIfCorrected();
      this.refreshField();
    });
  }

  private resyncing = false;

  /**
   * The pro shop's test drive: the given bowler (style, hand, release) throws
   * each ball at a normal 70% shot from their usual stance on a fresh pattern.
   */
  testDrive(bowler: { styleId: string; hand: 'right' | 'left'; release?: Release | null }, balls: TestDriveBall[], patternId: string) {
    this.coach ??= new Coach(this.R);
    const g = physicalGame(bowler);
    const aim = getStyle(bowler.styleId).defaultAim;
    const t: ThrowParams = {
      hand: bowler.hand,
      ballId: balls[0]?.ballId ?? 'hybrid-benchmark',
      laydownBoard: aim.laydownBoard,
      targetBoard: aim.targetBoard,
      speedMph: powerToSpeed(0.7, g.speedRange),
      revRpm: g.revRate,
      axisRotationDeg: g.axisRotationDeg,
      axisTiltDeg: g.axisTilt,
      launchErrorDeg: 0,
    };
    return this.coach.testDrive({ patternId, throw: t, balls });
  }

  /** Each lane's oil, for the oil map (both lanes of a pair). */
  oilLanes(): { label: string; grid: OilGrid }[] {
    const s = this.session;
    if (!s) return [];
    const m = this.match;
    const first = s.laneNumber ? s.laneNumber - (m?.laneIndex() ?? 0) : 0;
    if (m && m.pair) return m.oils.map((grid, i) => ({ label: `${i ? 'Right' : 'Left'} lane ${first + i}`, grid }));
    return [{ label: s.laneNumber ? `Lane ${s.laneNumber}` : 'Practice lane', grid: s.oil }];
  }

  /** Which bowling center to draw (purely visual). */
  setCenter(id: string) {
    this.centerId = id;
    this.scene.setCenter(id);
  }
  private centerId = 'neon-nights';
  /** Today's approaches (fixed for a game: by its id when it has one). */
  private approach: Approach = approachFor('neon-nights', 'start');
  /** The next game's key for its approaches (a server game's id). */
  private approachKey: string | null = null;

  /** A player's shoes and slide-foot setup now. */
  footwearOf(p: ClientPlayer): Footwear {
    return p.footwear ?? (p.isMe || !this.session?.players.some((x) => x.isMe) ? settings.value.footwear : HOUSE_SHOES);
  }

  /** The soles and heels a player can switch to. */
  shoePartsOf(p: ClientPlayer): { soleIds: string[]; heelIds: string[] } {
    if (p.shoeParts) return p.shoeParts;
    const shoe = getShoe(this.footwearOf(p).shoeId);
    return { soleIds: shoe.soles.map((x) => x.id), heelIds: shoe.heels.map((x) => x.id) };
  }

  /** Changes the current bowler's sole or heel (between shots, as on the lanes). */
  setFootwear(patch: Partial<Footwear>) {
    const s = this.session;
    if (!s || game.phase.value !== 'aiming') return;
    const p = this.player;
    const f = parseFootwear({ ...this.footwearOf(p), ...patch });
    p.footwear = f;
    if (!p.shoeParts && (p.isMe || !s.players.some((x) => x.isMe))) updateSettings({ footwear: f });
    p.onFootwear?.(f);
    this.refreshFooting();
    sound.tick(1.2);
  }

  private refreshFooting() {
    const s = this.session;
    if (!s) return;
    const p = s.players[s.currentIndex];
    if (!p) return;
    const footwear = this.footwearOf(p);
    const work = footwork(footwear, this.approach);
    game.footing.value = { approach: this.approach, footwear, work };
    this.scene.bowlerSlideOffset(work.slideOffset);
  }

  /**
   * The server replays every throw and keeps its own result. The two agree
   * (the simulation is deterministic), but if they ever don't, the server's
   * copy wins: once this game has nothing left to upload and the player is
   * between balls, reload it from the server.
   */
  private resyncIfCorrected() {
    const s = this.session;
    if (!(s instanceof MatchSession) || !s.local || this.resyncing) return;
    const localId = s.local.localId;
    const serverId = queue.serverId(localId);
    if (!corrections.value.has(localId) || !serverId || queue.pendingFor(localId) > 0) return;
    if (game.phase.value !== 'aiming' && game.phase.value !== 'over') return;
    this.resyncing = true;
    corrections.value = new Set([...corrections.value].filter((id) => id !== localId));
    // Keep what the server doesn't store: bags and career bowlers.
    const extras = s.players.map((p) => ({ bag: p.bag, bowler: p.bowler }));
    api
      .game(serverId)
      .then((detail) => {
        if (this.session !== s) return;
        this.resumeFromServer(detail, { players: extras });
        game.notice.value =
          "The server's replay of a ball came out differently from this device's, so the scoreboard now shows the server's result.";
      })
      .catch(() => {
        // Try again on the next change.
        corrections.value = new Set([...corrections.value, localId]);
      })
      .finally(() => (this.resyncing = false));
  }

  /** The current game's rules, when a game (not a challenge) is being bowled. */
  get match(): Match | null {
    return this.session instanceof MatchSession || this.session instanceof LiveSession ? this.session.match : null;
  }

  /** Other bowlers' shots waiting to be shown (live games). */
  private remoteQueue: LiveShot[] = [];
  private remoteShot: LiveShot | null = null;

  /** Starts (or rejoins) a live game. */
  startLive(room: LiveRoom, history: LiveShot[], me: ClientPlayer) {
    this.remoteQueue = [];
    this.remoteShot = null;
    this.begin(new LiveSession(room, history, me));
  }

  /**
   * Watches a saved game again, from ball `fromSeq`: the balls before it are
   * applied at once, then each later ball is rolled from its throw (the
   * simulation is deterministic, so it plays out exactly as it did), the
   * same way live games show other bowlers' shots.
   */
  startReplay(r: Replay, fromSeq = 0) {
    const shots: LiveShot[] = r.balls.map((b) => ({
      seq: b.seq,
      seat: b.seat,
      throw: b.throw,
      record: b.record,
      analysis: (b.analysis as LiveShot['analysis']) ?? null,
    }));
    const room: LiveRoom = {
      code: '',
      status: 'playing',
      patternId: r.patternId,
      lane: r.lane,
      pair: r.pair,
      gameId: r.id,
      seats: r.players.map((p) => ({
        name: p.name,
        styleId: p.styleId,
        hand: p.hand,
        ballId: p.ballId,
        isYou: false,
        connected: true,
        isHost: false,
      })),
      current: null,
      seq: 0,
    };
    const session = new LiveSession(room, shots.slice(0, fromSeq), { ...r.players[0], isMe: false }, r.prep);
    session.replay = true;
    this.remoteQueue = shots.slice(fromSeq);
    this.remoteShot = null;
    this.begin(session);
  }

  /** A replay with nothing left to play. */
  get replayFinished(): boolean {
    return this.session instanceof LiveSession && this.session.replay && !this.remoteShot && this.remoteQueue.length === 0;
  }

  /** A shot arrived from the server. Other bowlers' shots are replayed here. */
  receiveShot(shot: LiveShot) {
    const s = this.session;
    if (!(s instanceof LiveSession)) return;
    if (shot.seq < s.seq) {
      // Ours, already shown. If the server's replay came out differently, it wins.
      if (shot.corrected) {
        s.correct(shot);
        this.remoteQueue = this.remoteQueue.filter((q) => q.seq >= s.seq);
        game.notice.value = "The server's replay of your ball came out differently, so the scoreboard now shows the server's result.";
        if (game.phase.value === 'aiming' || game.phase.value === 'waiting') this.prepareBall();
        else this.bump();
      }
      return;
    }
    this.remoteQueue.push(shot);
  }

  /** Replays the next queued remote shot, if the lane is free. */
  private playQueuedRemote() {
    const s = this.session as LiveSession;
    const shot = this.remoteQueue.shift();
    if (!shot) return;
    if (shot.seq !== s.seq) return; // stale
    if (!shot.throw) {
      // A forfeited ball: nothing to roll.
      this.showRemoteResult(shot, null);
      return;
    }
    this.remoteShot = shot;
    this.sim.setPins(s.placementsForNextBall());
    this.scene.setBall(shot.throw.ballId);
    // Their bowler, just released at the foul line.
    this.scene.setBowlerLook(this.lookOf(shot.seat));
    this.scene.bowlerStance(handBoardToX(shot.throw.laydownBoard, shot.throw.hand), shot.throw.hand);
    this.scene.bowlerSwing({ progress: 1, arm: 0, released: true });
    this.sim.throwBall(shot.throw);
    this.accumulator = 0;
    this.fastForward = false;
    game.phase.value = 'rolling';
    this.scene.setCamera('follow');
    this.scene.setTrail(null);
  }

  private showRemoteResult(shot: LiveShot, simulatedStanding: number[] | null) {
    const s = this.session as LiveSession;
    const summary = s.apply(shot);
    // The server's result is the truth. If this device's simulation came out
    // differently (possible across browsers), show the real pins.
    const same = simulatedStanding && simulatedStanding.join() === [...shot.record.standing].sort((a, b) => a - b).join();
    if (!same) this.sim.setPins(shot.record.placements);
    const c = summary.celebration;
    game.celebration.value = c ? { ...c, id: ++this.celebrationId } : null;
    if (c && c.intensity > 0) sound.cheer(c.intensity);
    if (summary.gutter) sound.groan();
    if (shot.analysis && shot.throw) {
      game.lastShot.value = {
        analysis: shot.analysis as ShotAnalysis,
        release: { launchErrorDeg: shot.throw.launchErrorDeg, revFactor: 1, rating: 'good' },
        pinsDown: 0,
        power: 0,
      };
    }
    this.remoteShot = null;
    this.resultTimer = 0;
    game.phase.value = 'result';
    this.bump();
  }

  /** How the current game is saved (null for challenges and the rack behind the menu). */
  get local(): LocalGame | null {
    return this.session instanceof MatchSession ? this.session.local : null;
  }

  /**
   * Starts a new game. With `save`, the game is kept on this device after
   * every ball; with `upload` it is also sent to the server.
   */
  start(
    players: ClientPlayer[],
    patternId: string,
    opts: { save: boolean; upload: boolean; lane?: number; pair?: boolean } = { save: true, upload: false },
  ) {
    const local: LocalGame | null = opts.save
      ? {
          localId: newLocalId(),
          patternId,
          players: players.map((p) => ({ ...p })),
          records: [],
          synced: opts.upload,
          startedAt: new Date().toISOString(),
          lane: opts.lane ?? 0,
          pair: !!opts.pair,
        }
      : null;
    if (local) {
      saveLocalGame(local);
      if (opts.upload) {
        queue.push({
          type: 'create',
          localId: local.localId,
          body: {
            patternId,
            lane: opts.lane ?? 0,
            pair: !!opts.pair,
            players: players.map((p) => ({
              name: p.name,
              styleId: p.styleId,
              hand: p.hand,
              ballId: p.ballId,
              bumpers: p.bumpers,
              isMe: !!p.isMe,
              release: p.release ?? null,
            })),
          },
        });
      }
    }
    this.begin(new MatchSession(new Match(players, patternId, { pair: !!opts.pair }), players, local, opts.lane ?? 0));
  }

  /** Continues a game saved on this device. */
  resume(local: LocalGame) {
    this.begin(
      new MatchSession(
        Match.restore(local.players, local.patternId, local.records, { pair: !!local.pair, prep: local.prep }),
        local.players,
        local,
        local.lane ?? 0,
      ),
    );
  }

  /**
   * Continues a game saved on the server (e.g. started on another device, or
   * a career game). `players` can add what the server doesn't store (bags,
   * career attributes).
   */
  resumeFromServer(detail: GameDetail, extra: { players?: Partial<ClientPlayer>[] } = {}) {
    this.approachKey = detail.id;
    const local: LocalGame = {
      localId: newLocalId(),
      patternId: detail.patternId,
      players: detail.players.map(({ slot: _slot, ...p }, i) => ({ ...p, ...(extra.players?.[i] ?? {}) })),
      records: detail.rolls,
      synced: true,
      startedAt: detail.createdAt,
      lane: detail.lane,
      pair: detail.pair,
      prep: detail.prep,
    };
    queue.adopt(local.localId, detail.id);
    saveLocalGame(local);
    this.resume(local);
  }

  /** Starts a challenge. Signed-in players' scores are submitted when it ends. */
  startChallenge(def: ChallengeDef, player: ClientPlayer, submit: boolean) {
    this.begin(new ChallengeSession(def, [player], submit));
  }

  /** Gives up on a saved game that isn't loaded (e.g. before starting a new one). */
  static abandonSaved(local: LocalGame) {
    if (local.synced) queue.push({ type: 'abandon', localId: local.localId });
    saveLocalGame(null);
  }

  private begin(session: BowlSession) {
    this.approach = approachFor(this.centerId, this.approachKey ?? `${Date.now()}`);
    this.approachKey = null;
    // A game reloaded because of a correction keeps its notice; anything else clears it.
    if (!(session instanceof MatchSession && this.resyncing)) game.notice.value = null;
    this.session = session;
    this.sim.setOil(session.oil);
    this.sim.setTopography(session.topography ?? FLAT);
    this.sim.setLaneSurface(session.surface);
    this.aims = [];
    game.field.value = null;
    this.fieldFrames = -1;
    this.bagIndex = session.players.map(() => 0);
    this.strikeStance = [];
    this.spareMove = [];
    this.spareBall = [];
    game.lastShot.value = null;
    game.celebration.value = null;
    this.scene.setTrail(null);
    this.prepareBall();
    this.refreshField();
  }

  /** The game's field: frames of mine it was fetched at (-1: not yet), and whether a request is out. */
  private fieldFrames = -1;
  private fieldBusy = false;

  /**
   * Fetches who this game is against. Simulated rivals come once, whole;
   * real opponents' games only reach as far as the server has seen me bowl,
   * so they are fetched again after each frame has been saved.
   */
  private refreshField() {
    const s = this.session;
    if (!(s instanceof MatchSession) || !s.local || this.fieldBusy) return;
    const id = queue.serverId(s.local.localId);
    if (!id) return;
    const mine = framesDone(s.match.players[0].game);
    const have = game.field.value;
    if (this.fieldFrames >= 0 && (!have?.live || this.fieldFrames >= mine || queue.pendingFor(s.local.localId) > 0)) return;
    this.fieldBusy = true;
    api
      .gameField(id)
      .then((field) => {
        if (this.session !== s) return;
        this.fieldFrames = mine;
        game.field.value = field;
      })
      .catch(() => {
        // Offline or busy: tried again when the next ball is saved. The game itself never waits for it.
      })
      .finally(() => {
        this.fieldBusy = false;
        if (this.session !== s) this.refreshField();
      });
  }

  /** The current player on the current lane: where their aim is kept. */
  private get slot(): number {
    return this.session!.currentIndex * 2 + (this.match?.laneIndex() ?? 0);
  }

  /**
   * The aim to start from: this lane's, else the strike stance from the other
   * lane (not where a spare there took you), else the style's usual.
   */
  private aimHere(): Aim {
    const other = this.slot ^ 1;
    return {
      ...(this.aims[this.slot] ?? this.strikeStance[other]?.aim ?? this.aims[other] ?? getStyle(this.player.styleId).defaultAim),
    };
  }

  private bump() {
    game.version.value++;
  }

  private get player(): ClientPlayer {
    return this.session!.players[this.session!.currentIndex];
  }

  /** The ball the current player has selected. */
  currentBall(): BagBall {
    const bag = bagFor(this.player);
    return bag[Math.min(this.bagIndex[this.session!.currentIndex] ?? 0, bag.length - 1)];
  }

  private prepareBall() {
    const s = this.session!;
    if (s.isOver) {
      game.phase.value = 'over';
      this.scene.setCamera('pins');
      this.bump();
      return;
    }
    const player = this.player;
    this.sim.setOil(s.oil);
    this.sim.setTopography(s.topography ?? FLAT);
    this.sim.setLaneSurface(s.surface);
    this.sim.setBumpers(player.bumpers);
    this.sim.setPins(s.placementsForNextBall());
    this.scene.setLane(s.laneNumber ?? 0);
    this.meter = new TimingMeter({ fallTime: bowlerFor(player).meterFallTime });
    this.pendingThrow = null;
    this.fastForward = false;
    const mine = s.canBowl ? s.canBowl() : true;
    batch(() => {
      game.aim.value = this.aimHere();
      game.bagIndex.value = this.bagIndex[s.currentIndex] ?? 0;
      game.phase.value = mine ? 'aiming' : 'waiting';
      game.coach.value = null;
      game.meter.value = { phase: 'idle', position: 0, power: 0, speedMph: 0 };
    });
    this.resyncIfCorrected();
    this.scene.setBall(this.currentBall().ballId);
    this.refreshFooting();
    this.scene.setCamera('aim');
    this.refreshAim();
    this.scene.syncPins(this.sim.pinPoses());
    this.bump();
  }

  /** Switches the current player's ball (strike ball, spare ball...). */
  selectBall(index: number) {
    if (game.phase.value !== 'aiming' || !this.session) return;
    const bag = bagFor(this.player);
    const i = Math.max(0, Math.min(bag.length - 1, index));
    this.bagIndex[this.session.currentIndex] = i;
    game.bagIndex.value = i;
    this.scene.setBall(bag[i].ballId);
    game.coach.value = null;
    sound.tick(1.4);
  }

  private refreshAim() {
    const s = this.session;
    if (!s) return;
    const a = game.aim.value;
    const hand = this.player.hand;
    this.scene.holdBall(handBoardToX(a.laydownBoard, hand));
    this.scene.setBowlerLook(this.lookOf(s.currentIndex));
    this.scene.bowlerStance(handBoardToX(a.laydownBoard, hand), hand);
    this.scene.setAim(a.laydownBoard, a.targetBoard, hand, settings.value.showAimLine);
    this.scene.setOil(s.oil, settings.value.showOil);
  }

  /** Settings that affect the scene changed. */
  refreshView() {
    if (game.phase.value === 'aiming') this.refreshAim();
    else if (this.session) this.scene.setOil(this.session.oil, settings.value.showOil);
  }

  adjustAim(patch: Partial<Aim>) {
    if (game.phase.value !== 'aiming' || !this.session) return;
    const a = { ...game.aim.value, ...patch };
    a.laydownBoard = clamp(round(a.laydownBoard), 1, BOARDS);
    a.targetBoard = clamp(round(a.targetBoard), 1, BOARDS);
    a.axisRotationDeg = clamp(Math.round(a.axisRotationDeg), 0, 90);
    this.aims[this.slot] = a;
    game.aim.value = a;
    game.coach.value = null;
    this.refreshAim();
    sound.tick(1.2);
  }

  /** The bowl button / space bar / tap. */
  press() {
    sound.unlock();
    if (!this.session) return;
    const phase = game.phase.value;
    if (phase === 'aiming') {
      this.meter.click();
      game.phase.value = 'swinging';
      this.scene.setAim(game.aim.value.laydownBoard, game.aim.value.targetBoard, this.player.hand, false);
      this.scene.setCamera('approach');
      sound.tick(1);
    } else if (phase === 'swinging') {
      const done = this.meter.click();
      sound.tick(done ? 1.6 : 1.3);
      if (done) this.release();
    } else if (phase === 'rolling') {
      this.fastForward = true;
    } else if (phase === 'waiting') {
      return;
    } else if (phase === 'result') {
      this.resultTimer = RESULT_PAUSE; // skip the pause
    }
  }

  /**
   * A bowler with a measured spread doesn't throw the same shot twice: speed,
   * revs, tilt and rotation each vary a little (releaseVariation). Only real
   * throws vary; the coach plans with the average.
   */
  private vary(t: ThrowParams, release: ReleaseQuality): ThrowParams {
    const spread = this.player.release?.spread;
    if (!spread) return t;
    const v = releaseVariation(spread, Math.random);
    return {
      ...t,
      speedMph: t.speedMph + v.speedMph,
      revRpm: Math.max(0, t.revRpm + v.revRpm * release.revFactor),
      axisTiltDeg: Math.min(45, Math.max(0, t.axisTiltDeg + v.axisTiltDeg)),
      axisRotationDeg: Math.min(90, Math.max(0, t.axisRotationDeg + v.axisRotationDeg)),
    };
  }

  /** The throw the current player would make with a given power and release. */
  private throwFor(power: number, release: ReleaseQuality | null): ThrowParams {
    const player = this.player;
    const b = bowlerFor(player);
    const ball = this.currentBall();
    const a = game.aim.value;
    return {
      hand: player.hand,
      ballId: ball.ballId,
      laydownBoard: a.laydownBoard,
      targetBoard: a.targetBoard,
      speedMph: powerToSpeed(power, b.speedRange),
      revRpm: b.revRate * (release?.revFactor ?? 1),
      // Rotation and tilt are the bowler's release, not chosen per shot.
      axisRotationDeg: b.axisRotationDeg,
      axisTiltDeg: b.axisTilt,
      launchErrorDeg: release?.launchErrorDeg ?? 0,
      ...(ball.layout || ball.grit || ball.soak
        ? { equipment: { layout: ball.layout, grit: ball.grit, ...(ball.soak ? { soak: ball.soak } : {}) } }
        : {}),
    };
  }

  private release() {
    const r = this.meter.result()!;
    const s = this.session;
    if (s) this.aims[this.slot] = { ...game.aim.value };
    if (s && s.pinsForNextBall().length === 10)
      this.strikeStance[this.slot] = { aim: { ...game.aim.value }, ball: this.bagIndex[s.currentIndex] ?? 0 };
    // How the slide went: the wrong sole for the approach costs timing.
    const work = footwork(this.footwearOf(this.player), this.approach);
    const release = releaseQuality(r.releaseError + work.timingBias, bowlerFor(this.player).accuracy * work.accuracy);
    const params = this.vary(this.throwFor(r.power, release), release);
    this.pendingThrow = { params, release, power: r.power };
    this.scene.bowlerSwing({ progress: 1, arm: 0, released: true });
    this.sim.throwBall(params);
    this.accumulator = 0;
    game.phase.value = 'rolling';
    this.scene.setCamera('follow');
    this.scene.setTrail(null);
  }

  private finishShot() {
    const s = this.session!;
    const result = this.sim.result();
    if (this.remoteShot) {
      sound.stopRolling();
      this.scene.setTrail(result.path);
      this.showRemoteResult(this.remoteShot, result.standing);
      return;
    }
    const pinsBefore = s.pinsForNextBall().length;
    const summary = s.record(result, this.pendingThrow?.params ?? null);
    sound.stopRolling();
    const t = this.pendingThrow!;
    game.lastShot.value = { analysis: result.analysis, release: t.release, pinsDown: pinsBefore - result.standing.length, power: t.power };
    this.scene.setTrail(result.path);
    this.scene.setOil(s.oil, settings.value.showOil);
    const c = summary.celebration;
    game.celebration.value = c ? { ...c, id: ++this.celebrationId } : null;
    if (c && c.intensity > 0) sound.cheer(c.intensity);
    if (summary.gutter) sound.groan();
    this.resultTimer = 0;
    game.phase.value = 'result';
    this.bump();
  }

  /** Read-only numbers for debugging (exposed on window with ?debug). */
  debugInfo() {
    return {
      phase: game.phase.value,
      simTime: this.sim.time,
      frames: this.frames,
      settled: this.sim.isSettled(),
      ball: this.sim.ballPose()?.position ?? null,
      render: this.scene.stats(),
    };
  }
  private frames = 0;

  /**
   * How a player looks: their own look in live games, yours for you, and for
   * the other players on this device a different jersey colour each.
   */
  private lookOf(index: number): BowlerLook {
    const p = this.session?.players[index];
    if (p?.look) return p.look;
    if (p?.isMe || index === 0) return settings.value.look;
    const colour = JERSEY_COLOURS[index % JERSEY_COLOURS.length];
    return {
      ...DEFAULT_LOOK,
      jersey: colour === settings.value.look.jersey ? JERSEY_COLOURS[(index + 3) % JERSEY_COLOURS.length] : colour,
    };
  }

  /** Called once per animation frame. */
  frame(dt: number, draw = true) {
    this.frames++;
    dt = Math.min(dt, MAX_FRAME_DT);
    const phase = game.phase.value;
    if (phase === 'swinging') {
      const ended = this.meter.update(dt);
      // While rising, the marker is the power; once set, the power is fixed.
      const power = this.meter.phase === 'power' ? clamp(this.meter.position, 0, 1) : this.meter.power;
      game.meter.value = {
        phase: this.meter.phase,
        position: this.meter.position,
        power,
        speedMph: powerToSpeed(power, bowlerFor(this.player).speedRange),
      };
      if (ended) this.release();
      else this.scene.bowlerSwing(swingPose(this.meter.phase, this.meter.position, this.meter.power));
    }
    if (phase === 'rolling') {
      this.accumulator += dt * (this.fastForward ? 3 : 1);
      // Step at most the time that has passed, but never past the step where
      // the shot settles: the server replays the shot to exactly that step.
      const want = Math.min(Math.floor(this.accumulator / SIM_DT), MAX_STEPS_PER_FRAME * (this.fastForward ? 3 : 1));
      this.sim.advance(want);
      this.accumulator -= want * SIM_DT;
      if (want >= MAX_STEPS_PER_FRAME) this.accumulator = 0; // slow device: don't spiral
      const v = this.sim.ballVelocity();
      const pose = this.sim.ballPose();
      if (v && pose) sound.setRolling(Math.hypot(v.x, v.z), Math.abs(pose.position.x) < HALF_WIDTH && pose.position.y > 0.05);
      if (this.sim.ballHasReachedPins()) this.scene.setCamera('pins');
      if (this.sim.isSettled()) this.finishShot();
    }
    if (phase === 'result' || phase === 'over') {
      // Keep simulating so pins finish falling while the result shows.
      this.sim.step();
      this.sim.step();
    }
    if (phase === 'result') {
      this.resultTimer += dt;
      if (this.resultTimer >= RESULT_PAUSE) this.prepareBall();
    }
    if (phase === 'waiting' && this.remoteQueue.length) this.playQueuedRemote();
    if (phase === 'rolling' || phase === 'result' || phase === 'over') {
      this.scene.syncBall(this.sim.ballPose());
      this.scene.syncPins(this.sim.pinPoses());
    }
    this.scene.bowlerTick(dt);
    const ballPose = phase === 'rolling' ? this.sim.ballPose() : null;
    this.scene.updateCamera(dt, ballPose?.position ?? null);
    if (draw) this.scene.render();
  }

  /**
   * Coach: finds the target that sends this player's ball into the pocket at
   * about 70% power on the current (worn) oil. Uses its own simulation so the
   * real pins aren't disturbed.
   */
  suggestLine() {
    const s = this.session;
    if (!s || game.phase.value !== 'aiming') return;
    game.coaching.value = true;
    game.coach.value = null;
    this.coach ??= new Coach(this.R);
    const asked = s;
    // A spare: the spare plan (key pin, cross-lane stance) and the spare ball, if in the bag.
    const leave = s.pinsForNextBall();
    const plan = leave.length < 10 ? sparePlan(leave, this.player.hand) : null;
    let switched: string | null = null;
    let backToStrike: string | null = null;
    const i = s.currentIndex;
    const slot = this.slot;
    if (plan) {
      const bag = bagFor(this.player);
      const spare = bag.findIndex((b) => getBall(b.ballId).coverstock === 'plastic');
      if (spare >= 0 && spare !== (this.bagIndex[i] ?? 0)) {
        this.selectBall(spare);
        switched = getBall(bag[spare].ballId).name;
      }
      this.adjustAim({ laydownBoard: plan.laydown });
      this.spareMove[slot] = game.aim.value.laydownBoard;
      if (switched) this.spareBall[i] = spare;
    } else {
      // A full rack after the spare coach moved you: back to your strike stance (and strike ball),
      // unless you have moved your feet yourself since.
      const moved = this.spareMove[slot];
      const home = this.strikeStance[slot] ?? this.strikeStance[slot ^ 1];
      if (home && (moved === undefined || game.aim.value.laydownBoard === moved)) {
        const ball = this.spareBall[i];
        let withBall = '';
        if (ball !== undefined && (this.bagIndex[i] ?? 0) === ball && home.ball !== ball) {
          this.selectBall(home.ball);
          withBall = getBall(bagFor(this.player)[home.ball].ballId).name;
        }
        if (moved !== undefined) {
          this.adjustAim({ laydownBoard: home.aim.laydownBoard, targetBoard: home.aim.targetBoard });
          backToStrike = `Back to your strike stance on board ${home.aim.laydownBoard}${withBall ? ` with your ${withBall}` : ''}.`;
        } else if (withBall) backToStrike = `Back to your ${withBall}.`;
      }
      this.spareBall[i] = undefined;
      this.spareMove[slot] = undefined;
    }
    const req = { ...coachRequest(0, s.oil, s.topography, s.surface, this.throwFor(0.7, null)), ...(plan ? { pocket: plan.board } : {}) };
    const run = (): Promise<CoachReply> => this.coach!.find(req).then((r) => (r.error === 'retry' ? this.coach!.find(req) : r));
    void run().then((reply) => {
      game.coaching.value = false;
      // Ignore an answer that arrives after the player moved on.
      if (this.session !== asked || game.phase.value !== 'aiming') return;
      const a = game.aim.value;
      const line = reply.line;
      if (!line) {
        game.coach.value =
          (backToStrike ? `${backToStrike} ` : '') +
          (reply.error
            ? 'The coach could not read the lane just now. Try again.'
            : plan
              ? `${plan.advice} No line from board ${a.laydownBoard} with this ball: try a straighter (spare) ball.`
              : `No pocket line from board ${a.laydownBoard} with this ball. Try moving your feet or another ball.`);
        return;
      }
      const t = Math.round(line.targetBoard * 2) / 2;
      this.adjustAim({ targetBoard: t });
      if (plan) {
        game.coach.value = `${plan.advice} Stand on board ${a.laydownBoard}, aim at board ${t}${switched ? `, with your ${switched}` : ''}.`;
        return;
      }
      game.coach.value = `${backToStrike ? `${backToStrike} ` : ''}Aim at board ${t} with about 70% power. Breakpoint near board ${line.analysis.breakpointBoard.toFixed(0)} at ${line.analysis.breakpointFt.toFixed(0)} ft, entering at ${line.analysis.entryAngleDeg.toFixed(1)}°.`;
    });
  }
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}
function round(v: number) {
  return Math.round(v * 2) / 2;
}
