import { batch, signal } from '@preact/signals';
import {
  BOARDS,
  cloneOilGrid,
  createOilGrid,
  findPocketLine,
  FLAT,
  getOilPattern,
  getStyle,
  HALF_WIDTH,
  handBoardToX,
  LaneSim,
  Match,
  powerToSpeed,
  releaseQuality,
  SIM_DT,
  TimingMeter,
  type Aim,
  type ChallengeDef,
  type LaneTopography,
  type LaneSurfaceId,
  LANE_SURFACES,
  type Rapier,
  type ReleaseQuality,
  type ShotAnalysis,
  type ThrowParams,
} from '@pinaction/core';
import type { LaneScene } from '../render/laneScene';
import { sound } from '../audio';
import { settings } from '../settings';
import type { Celebration } from './celebrations';
import { newLocalId, saveLocalGame, type LocalGame } from '../net/localGame';
import { queue } from '../net/account';
import type { GameDetail } from '../net/api';
import { bagFor, bowlerFor, ChallengeSession, MatchSession, type BagBall, type BowlSession, type ClientPlayer } from './session';

export type { ClientPlayer, BagBall } from './session';

export type Phase = 'aiming' | 'swinging' | 'rolling' | 'result' | 'over';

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
  meter: signal({ phase: 'idle' as TimingMeter['phase'], position: 0, power: 0 }),
  lastShot: signal<LastShot | null>(null),
  celebration: signal<(Celebration & { id: number }) | null>(null),
  coach: signal<string | null>(null),
  coaching: signal(false),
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
export class GameController {
  session: BowlSession | null = null;
  private sim: LaneSim;
  private meter = new TimingMeter();
  private aims: Aim[] = [];
  private bagIndex: number[] = [];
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
    this.sim.onImpact = (_kind, strength) => sound.clack(strength);
  }

  /** The current game's rules, when a game (not a challenge) is being bowled. */
  get match(): Match | null {
    return this.session instanceof MatchSession ? this.session.match : null;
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
    opts: { save: boolean; upload: boolean; topography?: LaneTopography; surfaceId?: LaneSurfaceId } = { save: true, upload: false },
  ) {
    const local: LocalGame | null = opts.save
      ? {
          localId: newLocalId(),
          patternId,
          players: players.map((p) => ({ ...p })),
          records: [],
          synced: opts.upload,
          startedAt: new Date().toISOString(),
          topography: opts.topography,
          surfaceId: opts.surfaceId,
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
            players: players.map((p) => ({
              name: p.name,
              styleId: p.styleId,
              hand: p.hand,
              ballId: p.ballId,
              bumpers: p.bumpers,
              isMe: !!p.isMe,
            })),
          },
        });
      }
    }
    this.begin(
      new MatchSession(new Match(players, patternId), players, local, opts.topography, LANE_SURFACES[opts.surfaceId ?? 'synthetic']),
    );
  }

  /** Continues a game saved on this device. */
  resume(local: LocalGame) {
    this.begin(
      new MatchSession(
        Match.restore(local.players, local.patternId, local.records),
        local.players,
        local,
        local.topography,
        LANE_SURFACES[local.surfaceId ?? 'synthetic'],
      ),
    );
  }

  /**
   * Continues a game saved on the server (e.g. started on another device, or
   * a career game). `players` can add what the server doesn't store (bags,
   * career attributes).
   */
  resumeFromServer(
    detail: GameDetail,
    extra: { players?: Partial<ClientPlayer>[]; topography?: LaneTopography; surfaceId?: LaneSurfaceId } = {},
  ) {
    const local: LocalGame = {
      localId: newLocalId(),
      patternId: detail.patternId,
      players: detail.players.map(({ slot: _slot, ...p }, i) => ({ ...p, ...(extra.players?.[i] ?? {}) })),
      records: detail.rolls,
      synced: true,
      startedAt: detail.createdAt,
      topography: extra.topography,
      surfaceId: extra.surfaceId,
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
    this.session = session;
    this.sim.setOil(session.oil);
    this.sim.setTopography(session.topography ?? FLAT);
    this.sim.setLaneSurface(session.surface);
    this.aims = session.players.map((p) => ({ ...getStyle(p.styleId).defaultAim }));
    this.bagIndex = session.players.map(() => 0);
    game.lastShot.value = null;
    game.celebration.value = null;
    this.scene.setTrail(null);
    this.prepareBall();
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
    this.sim.setBumpers(player.bumpers);
    this.sim.setPins(s.placementsForNextBall());
    this.meter = new TimingMeter({ fallTime: bowlerFor(player).meterFallTime });
    this.pendingThrow = null;
    this.fastForward = false;
    batch(() => {
      game.aim.value = { ...this.aims[s.currentIndex] };
      game.bagIndex.value = this.bagIndex[s.currentIndex] ?? 0;
      game.phase.value = 'aiming';
      game.coach.value = null;
      game.meter.value = { phase: 'idle', position: 0, power: 0 };
    });
    this.scene.setBall(this.currentBall().ballId);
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
    this.aims[this.session.currentIndex] = a;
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
      sound.tick(1);
    } else if (phase === 'swinging') {
      const done = this.meter.click();
      sound.tick(done ? 1.6 : 1.3);
      if (done) this.release();
    } else if (phase === 'rolling') {
      this.fastForward = true;
    } else if (phase === 'result') {
      this.resultTimer = RESULT_PAUSE; // skip the pause
    }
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
      axisRotationDeg: a.axisRotationDeg,
      axisTiltDeg: b.axisTilt,
      launchErrorDeg: release?.launchErrorDeg ?? 0,
      ...(ball.layout || ball.grit ? { equipment: { layout: ball.layout, grit: ball.grit } } : {}),
    };
  }

  private release() {
    const r = this.meter.result()!;
    const release = releaseQuality(r.releaseError, bowlerFor(this.player).accuracy);
    const params = this.throwFor(r.power, release);
    this.pendingThrow = { params, release, power: r.power };
    this.sim.throwBall(params);
    this.accumulator = 0;
    game.phase.value = 'rolling';
    this.scene.setCamera('follow');
    this.scene.setTrail(null);
  }

  private finishShot() {
    const s = this.session!;
    const result = this.sim.result();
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
    };
  }
  private frames = 0;

  /** Called once per animation frame. */
  frame(dt: number) {
    this.frames++;
    dt = Math.min(dt, MAX_FRAME_DT);
    const phase = game.phase.value;
    if (phase === 'swinging') {
      const ended = this.meter.update(dt);
      game.meter.value = { phase: this.meter.phase, position: this.meter.position, power: this.meter.power };
      if (ended) this.release();
    }
    if (phase === 'rolling') {
      this.accumulator += dt * (this.fastForward ? 3 : 1);
      let steps = 0;
      while (this.accumulator >= SIM_DT && steps < MAX_STEPS_PER_FRAME * (this.fastForward ? 3 : 1)) {
        this.sim.step();
        this.accumulator -= SIM_DT;
        steps++;
      }
      if (steps >= MAX_STEPS_PER_FRAME) this.accumulator = 0; // slow device: don't spiral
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
    if (phase === 'rolling' || phase === 'result' || phase === 'over') {
      this.scene.syncBall(this.sim.ballPose());
      this.scene.syncPins(this.sim.pinPoses());
    }
    const ballPose = phase === 'rolling' ? this.sim.ballPose() : null;
    this.scene.updateCamera(dt, ballPose?.position ?? null);
    this.scene.render();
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
    // Let the "thinking" state render before the search blocks for a moment.
    setTimeout(() => {
      const a = game.aim.value;
      const probe = new LaneSim(this.R, cloneOilGrid(s.oil));
      probe.setTopography(s.topography);
      probe.setLaneSurface(s.surface);
      const line = findPocketLine(probe, this.throwFor(0.7, null));
      probe.world.free();
      game.coaching.value = false;
      if (!line) {
        game.coach.value = `No pocket line from board ${a.laydownBoard} with this hook. Try moving your feet or changing the hook.`;
        return;
      }
      const t = Math.round(line.targetBoard * 2) / 2;
      this.adjustAim({ targetBoard: t });
      game.coach.value = `Aim at board ${t} with about 70% power. Breakpoint near board ${line.analysis.breakpointBoard.toFixed(0)} at ${line.analysis.breakpointFt.toFixed(0)} ft, entering at ${line.analysis.entryAngleDeg.toFixed(1)}°.`;
    }, 30);
  }
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}
function round(v: number) {
  return Math.round(v * 2) / 2;
}
