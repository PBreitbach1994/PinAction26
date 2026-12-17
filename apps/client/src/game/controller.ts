import { batch, signal } from '@preact/signals';
import {
  BOARDS,
  createOilGrid,
  findPocketLine,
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
  cloneOilGrid,
  toShotRecord,
  type Aim,
  type PlayerSetup,
  type Rapier,
  type ReleaseQuality,
  type ShotAnalysis,
  type ShotOutcome,
  type ThrowParams,
} from '@pinaction/core';
import type { LaneScene } from '../render/laneScene';
import { sound } from '../audio';
import { settings } from '../settings';
import { celebrationFor, type Celebration } from './celebrations';
import { newLocalId, saveLocalGame, type LocalGame } from '../net/localGame';
import { queue } from '../net/account';
import type { GameDetail } from '../net/api';

/** A bowler as the client knows them: the rules' setup plus "is this the signed-in user". */
export type ClientPlayer = PlayerSetup & { isMe?: boolean };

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
  /** Bumped whenever the match changes, so the scoreboard re-renders. */
  version: signal(0),
  aim: signal<Aim>({ laydownBoard: 14, targetBoard: 9, axisRotationDeg: 45 }),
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
 * Runs a game: owns the Match (rules), the LaneSim (physics) and drives the
 * LaneScene (graphics) each frame.
 */
export class GameController {
  match: Match | null = null;
  private sim: LaneSim;
  private meter = new TimingMeter();
  private aims: Aim[] = [];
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

  /** The game being played and how it is saved (null for the rack shown behind the menu). */
  local: LocalGame | null = null;

  /**
   * Starts a new game. With `save`, the game is kept on this device after
   * every ball; with `upload` it is also sent to the server.
   */
  start(players: ClientPlayer[], patternId: string, opts: { save: boolean; upload: boolean } = { save: true, upload: false }) {
    this.local = opts.save
      ? {
          localId: newLocalId(),
          patternId,
          players: players.map((p) => ({ ...p })),
          records: [],
          synced: opts.upload,
          startedAt: new Date().toISOString(),
        }
      : null;
    if (this.local) {
      saveLocalGame(this.local);
      if (opts.upload) {
        queue.push({
          type: 'create',
          localId: this.local.localId,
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
    this.begin(new Match(players, patternId));
  }

  /** Continues a game saved on this device. */
  resume(local: LocalGame) {
    this.local = local;
    this.begin(Match.restore(local.players, local.patternId, local.records));
  }

  /** Continues a game saved on the server (e.g. started on another device). */
  resumeFromServer(detail: GameDetail) {
    const local: LocalGame = {
      localId: newLocalId(),
      patternId: detail.patternId,
      players: detail.players.map(({ slot: _slot, ...p }) => p),
      records: detail.rolls,
      synced: true,
      startedAt: detail.createdAt,
    };
    queue.adopt(local.localId, detail.id);
    saveLocalGame(local);
    this.resume(local);
  }

  /** Gives up on a saved game that isn't loaded (e.g. before starting a new one). */
  static abandonSaved(local: LocalGame) {
    if (local.synced) queue.push({ type: 'abandon', localId: local.localId });
    saveLocalGame(null);
  }

  /** Gives up on the current game (it stays in history as abandoned). */
  abandon() {
    const l = this.local;
    if (l && !this.match?.isOver) {
      if (l.synced) queue.push({ type: 'abandon', localId: l.localId });
      saveLocalGame(null);
    }
    this.local = null;
  }

  private begin(match: Match) {
    this.match = match;
    const players = match.players.map((p) => p.setup);
    this.sim.setOil(this.match.oil);
    this.aims = players.map((p) => ({ ...getStyle(p.styleId).defaultAim }));
    game.lastShot.value = null;
    game.celebration.value = null;
    this.scene.setTrail(null);
    this.prepareBall();
  }

  private bump() {
    game.version.value++;
  }

  private prepareBall() {
    const m = this.match!;
    if (m.isOver) {
      game.phase.value = 'over';
      this.scene.setCamera('pins');
      this.bump();
      return;
    }
    const player = m.currentPlayer.setup;
    this.sim.setOil(m.oil);
    this.sim.setBumpers(player.bumpers);
    this.sim.setPins(m.placementsForNextBall());
    this.meter.reset();
    this.pendingThrow = null;
    this.fastForward = false;
    batch(() => {
      game.aim.value = { ...this.aims[m.current] };
      game.phase.value = 'aiming';
      game.coach.value = null;
      game.meter.value = { phase: 'idle', position: 0, power: 0 };
    });
    this.scene.setBall(player.ballId);
    this.scene.setCamera('aim');
    this.refreshAim();
    this.scene.syncPins(this.sim.pinPoses());
    this.bump();
  }

  private refreshAim() {
    const m = this.match;
    if (!m) return;
    const a = game.aim.value;
    const hand = m.currentPlayer.setup.hand;
    this.scene.holdBall(handBoardToX(a.laydownBoard, hand));
    this.scene.setAim(a.laydownBoard, a.targetBoard, hand, settings.value.showAimLine);
    this.scene.setOil(m.oil, settings.value.showOil);
  }

  /** Settings that affect the scene changed. */
  refreshView() {
    if (game.phase.value === 'aiming') this.refreshAim();
    else if (this.match) this.scene.setOil(this.match.oil, settings.value.showOil);
  }

  adjustAim(patch: Partial<Aim>) {
    if (game.phase.value !== 'aiming' || !this.match) return;
    const a = { ...game.aim.value, ...patch };
    // Laydown can be anywhere on the lane; the target must keep the ball on it at the arrows.
    a.laydownBoard = clamp(round(a.laydownBoard), 1, BOARDS);
    a.targetBoard = clamp(round(a.targetBoard), 1, BOARDS);
    a.axisRotationDeg = clamp(Math.round(a.axisRotationDeg), 0, 90);
    this.aims[this.match.current] = a;
    game.aim.value = a;
    game.coach.value = null;
    this.refreshAim();
    sound.tick(1.2);
  }

  /** The bowl button / space bar / tap. */
  press() {
    sound.unlock();
    const phase = game.phase.value;
    if (phase === 'aiming') {
      this.meter.click();
      game.phase.value = 'swinging';
      this.scene.setAim(game.aim.value.laydownBoard, game.aim.value.targetBoard, this.match!.currentPlayer.setup.hand, false);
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

  private release() {
    const m = this.match!;
    const r = this.meter.result()!;
    const { style } = m.currentEquipment();
    const player = m.currentPlayer.setup;
    const release = releaseQuality(r.releaseError, style.accuracy);
    const a = game.aim.value;
    const params: ThrowParams = {
      hand: player.hand,
      ballId: player.ballId,
      laydownBoard: a.laydownBoard,
      targetBoard: a.targetBoard,
      speedMph: powerToSpeed(r.power, style.speedRange),
      revRpm: style.revRate * release.revFactor,
      axisRotationDeg: a.axisRotationDeg,
      axisTiltDeg: style.axisTilt,
      launchErrorDeg: release.launchErrorDeg,
    };
    this.pendingThrow = { params, release, power: r.power };
    this.sim.throwBall(params);
    this.accumulator = 0;
    game.phase.value = 'rolling';
    this.scene.setCamera('follow');
    this.scene.setTrail(null);
  }

  private finishShot() {
    const m = this.match!;
    const result = this.sim.result();
    const pinsBefore = m.pinsForNextBall().length;
    const record = toShotRecord(result);
    const outcome: ShotOutcome = m.recordShotRecord(record);
    this.persist(record, result.analysis);
    sound.stopRolling();
    const t = this.pendingThrow!;
    game.lastShot.value = { analysis: result.analysis, release: t.release, pinsDown: pinsBefore - result.standing.length, power: t.power };
    this.scene.setTrail(result.path);
    this.scene.setOil(m.oil, settings.value.showOil);
    const c = celebrationFor(outcome.events, outcome.streak, outcome.roll.pins);
    game.celebration.value = c ? { ...c, id: ++this.celebrationId } : null;
    if (c && c.intensity > 0) sound.cheer(c.intensity);
    if (c?.tone === 'bad' && outcome.events.includes('gutter')) sound.groan();
    this.resultTimer = 0;
    game.phase.value = 'result';
    this.bump();
  }

  /** Saves the ball on this device and queues it for the server. */
  private persist(record: ReturnType<typeof toShotRecord>, analysis: ShotAnalysis) {
    const l = this.local;
    if (!l) return;
    l.records.push(record);
    if (l.synced) {
      queue.push({
        type: 'roll',
        localId: l.localId,
        body: { seq: l.records.length - 1, record, throw: this.pendingThrow?.params, analysis: { ...analysis } },
      });
    }
    // A finished game lives on in the server's history; nothing left to resume.
    saveLocalGame(this.match!.isOver ? null : l);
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
    const m = this.match;
    if (!m || game.phase.value !== 'aiming') return;
    game.coaching.value = true;
    game.coach.value = null;
    // Let the "thinking" state render before the search blocks for a moment.
    setTimeout(() => {
      const { style } = m.currentEquipment();
      const player = m.currentPlayer.setup;
      const a = game.aim.value;
      const probe = new LaneSim(this.R, cloneOilGrid(m.oil));
      const line = findPocketLine(probe, {
        hand: player.hand,
        ballId: player.ballId,
        laydownBoard: a.laydownBoard,
        targetBoard: a.targetBoard,
        speedMph: powerToSpeed(0.7, style.speedRange),
        revRpm: style.revRate,
        axisRotationDeg: a.axisRotationDeg,
        axisTiltDeg: style.axisTilt,
        launchErrorDeg: 0,
      });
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

  reoil() {
    if (!this.match) return;
    this.match.reoil();
    this.refreshView();
  }
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}
function round(v: number) {
  return Math.round(v * 2) / 2;
}
