import RAPIER from '@dimforge/rapier3d-compat';
import { ballGrip, getBall, type BallSetup, type BallSpec } from './balls';
import { FLAT, slopeAt, type LaneTopography } from './topography';
import {
  APPROACH_LENGTH,
  GUTTER_DEPTH,
  GUTTER_WIDTH,
  HALF_WIDTH,
  HEADPIN_Z,
  KICKBACK_HEIGHT,
  LANE_WIDTH,
  PIN_COG_HEIGHT,
  PIN_DECK_END_Z,
  PIN_DECK_START_Z,
  PIN_HEIGHT,
  PIN_MASS,
  PIN_PROFILE_IN,
  PIN_SPOTS,
  PIT_DEPTH,
  PIT_END_Z,
  xToBoard,
} from './lane';
import { LANE_PHYSICS, oilAt, oilCoverage, type OilGrid } from './oil';
import { BALL_RADIUS, ballMass, handBoardToX, releaseState, type ThrowParams, type Vec3 } from './throw';
import type { Hand } from './bowler';
import { FT, G, IN, MPH, toMph } from './units';

export type Rapier = typeof RAPIER;

let ready: Promise<Rapier> | null = null;
/** Loads the physics engine (WebAssembly). Safe to call many times. */
export function initPhysics(): Promise<Rapier> {
  if (!ready) ready = RAPIER.init().then(() => RAPIER);
  return ready;
}

export const SIM_DT = 1 / 240;

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface BodyPose {
  position: Vec3;
  rotation: Quat;
}

/** Where to stand a pin for the next ball. */
export interface PinPlacement {
  num: number; // 1..10
  x: number;
  z: number;
}

export interface ShotAnalysis {
  launchSpeedMph: number;
  /** Speed when the ball reached the pins (or the end of the lane). */
  impactSpeedMph: number;
  revRpm: number;
  /** Board (hand-relative) the ball crossed at the arrows. */
  boardAtArrows: number;
  /** Furthest point towards the hand-side gutter. */
  breakpointBoard: number;
  breakpointFt: number;
  /** Where the ball stopped skidding and went into a full roll (ft), or null. */
  rollFt: number | null;
  /** Angle the ball entered the pins at, in degrees. */
  entryAngleDeg: number;
  /** Board (hand-relative) the ball was on when it reached the head pin. */
  boardAtPins: number;
  gutter: boolean;
}

export interface ShotResult {
  standing: number[];
  /** Positions of standing pins, for the pinsetter to respot them. */
  placements: PinPlacement[];
  analysis: ShotAnalysis;
  /** Ball path on the lane bed (sampled), used for oil breakdown and drawing the track. */
  path: Vec3[];
}

/**
 * Pin collider: convex hull of the pin profile, origin at the base.
 *
 * The base ring that touches the deck is a hexagon. A finer base polygon
 * (lots of coplanar vertices) makes the contact manifold unstable and pins
 * rock and topple on their own; see test/pins.test.ts. With a hexagon a pin
 * tipped under ~8.5 degrees rights itself and one tipped further falls,
 * which matches a real pin (base radius 1 in, centre of gravity 5.75 in up).
 */
export function pinHullPoints(): Float32Array {
  const pts: number[] = [];
  const baseSegs = 6;
  const bodySegs = 16;
  for (const [h, r] of PIN_PROFILE_IN) {
    if (r === 0) continue; // no centre points: they create degenerate coplanar faces
    const segs = h === 0 ? baseSegs : bodySegs;
    const offset = h === 0 ? 0 : Math.PI / bodySegs;
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2 + offset;
      pts.push(Math.cos(a) * r * IN, h * IN, Math.sin(a) * r * IN);
    }
  }
  pts.push(0, PIN_HEIGHT, 0);
  return new Float32Array(pts);
}

const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };

/**
 * Floors are solid slabs this thick (half-height, metres). Thin boxes let a
 * ball pressed hard by pins be pushed out of the bottom; see
 * "the ball never leaves the lane" in test/physics.test.ts.
 */
const SLAB = 1;
/** Below this the ball has left the world (it can't really get here). */
const OUT_OF_WORLD_Y = -PIT_DEPTH - 0.5;

/** Approximate pin moments of inertia about its centre of gravity (kg m^2). */
const PIN_INERTIA = { x: 0.0185, y: 0.0021, z: 0.0185 };

/**
 * The collider for one pin: shape, mass, centre of gravity and contact
 * properties. Shared by the game and the tests so they can't drift apart.
 */
export function pinColliderDesc(R: Rapier, hull: Float32Array = pinHullPoints()): RAPIER.ColliderDesc {
  return (
    R.ColliderDesc.convexHull(hull)!
      .setMassProperties(PIN_MASS, { x: 0, y: PIN_COG_HEIGHT, z: 0 }, PIN_INERTIA, IDENTITY)
      // "Max" wins over the lane surface's "Min" rule, so pins get this
      // friction against the deck (and against everything else).
      .setFriction(PIN_FRICTION)
      .setFrictionCombineRule(R.CoefficientCombineRule.Max)
      .setRestitution(0.5)
  );
}

/**
 * The lane surface collider: a solid slab whose top is at y = 0, centred on
 * `centreZ`. Shared by the game and the tests.
 */
export function laneSurfaceDesc(R: Rapier, halfLength: number, centreZ = 0): RAPIER.ColliderDesc {
  return (
    R.ColliderDesc.cuboid(HALF_WIDTH, SLAB, halfLength)
      .setTranslation(0, -SLAB, centreZ)
      .setFriction(0)
      .setFrictionCombineRule(R.CoefficientCombineRule.Min)
      // Low and "Min" so pins settle instead of rocking.
      .setRestitution(0.12)
      .setRestitutionCombineRule(R.CoefficientCombineRule.Min)
  );
}
/** Height of the pin deck surface (the same continuous surface as the lane). */
export const DECK_TOP = 0;
/** Friction of pins against the deck, each other and the ball. */
export const PIN_FRICTION = 0.25;

/**
 * One lane: the physics world, the ball and the pins. Pure simulation, no
 * rendering, so it can also run headless (tests, and later server-side score
 * verification).
 */
export class LaneSim {
  readonly world: RAPIER.World;
  private R: Rapier;
  private pins: (RAPIER.RigidBody | null)[] = new Array(10).fill(null);
  private ball: RAPIER.RigidBody | null = null;
  private ballSpec: BallSpec = getBall('');
  private ballSetup: BallSetup = {};
  private grip = ballGrip(getBall(''));
  private topography: LaneTopography = FLAT;
  private bumperColliders: RAPIER.Collider[] = [];
  private oil: OilGrid;
  private throwParams: ThrowParams | null = null;

  time = 0;
  private reachedPinsAt: number | null = null;
  private analysis: Partial<ShotAnalysis> & { maxOut: number; maxOutZ: number } = { maxOut: -Infinity, maxOutZ: 0 };
  private path: Vec3[] = [];
  private stepCount = 0;
  private ballGone = false;
  /** Fired when the ball first touches a pin, and when pins hit each other hard. */
  onImpact: ((kind: 'ball-pin' | 'pin-pin', strength: number) => void) | null = null;
  private eventQueue: RAPIER.EventQueue;
  private handles = new Map<number, 'ball' | 'pin'>();

  constructor(R: Rapier, oil: OilGrid) {
    this.R = R;
    this.oil = oil;
    this.world = new R.World({ x: 0, y: -G, z: 0 });
    this.world.timestep = SIM_DT;
    this.world.numSolverIterations = 8;
    this.eventQueue = new R.EventQueue(true);
    this.buildLane();
  }

  setOil(oil: OilGrid) {
    this.oil = oil;
  }

  private fixed(desc: RAPIER.ColliderDesc) {
    this.world.createCollider(desc);
  }

  private buildLane() {
    const R = this.R;
    // One continuous surface from the approach to the back of the pin deck.
    // A separate pin-deck collider left a seam the ball could catch on (a
    // "ghost collision" that made it hop just before the head pin).
    //
    // The surface itself has zero engine friction: the ball's friction is
    // computed from the oil pattern in applyLaneFriction(), and pins get
    // theirs because their colliders use the "Max" combine rule.
    const laneLen = APPROACH_LENGTH - PIN_DECK_END_Z;
    this.fixed(laneSurfaceDesc(R, laneLen / 2, APPROACH_LENGTH - laneLen / 2));
    // Gutters, either side, running the full length.
    const gutterLen = 0 - PIN_DECK_END_Z;
    for (const s of [-1, 1]) {
      this.fixed(
        R.ColliderDesc.cuboid(GUTTER_WIDTH / 2, SLAB, gutterLen / 2 + 0.5)
          .setTranslation(s * (HALF_WIDTH + GUTTER_WIDTH / 2), -GUTTER_DEPTH - SLAB, PIN_DECK_END_Z / 2 + 0.5)
          .setFriction(0.25)
          .setRestitution(0.1),
      );
      // Low divider (capping) between lanes.
      this.fixed(
        R.ColliderDesc.cuboid(0.02, 0.06, (APPROACH_LENGTH - PIT_END_Z) / 2)
          .setTranslation(s * (HALF_WIDTH + GUTTER_WIDTH + 0.02), 0.02, (APPROACH_LENGTH + PIT_END_Z) / 2)
          .setFriction(0.2),
      );
      // Kickbacks: tall side walls around the pin deck.
      const kbStart = HEADPIN_Z + 0.9;
      this.fixed(
        // From the pit floor up to KICKBACK_HEIGHT above the deck, as on a real lane.
        R.ColliderDesc.cuboid(0.05, (KICKBACK_HEIGHT + PIT_DEPTH) / 2, (kbStart - PIT_END_Z) / 2)
          .setTranslation(s * (HALF_WIDTH + GUTTER_WIDTH + 0.05), (KICKBACK_HEIGHT - PIT_DEPTH) / 2, (kbStart + PIT_END_Z) / 2)
          .setFriction(0.3)
          .setRestitution(0.55),
      );
      // Bumpers (disabled unless turned on).
      const bLen = 0 - (HEADPIN_Z + 0.4);
      const bumper = this.world.createCollider(
        R.ColliderDesc.cuboid(GUTTER_WIDTH / 2, 0.1, bLen / 2)
          .setTranslation(s * (HALF_WIDTH + GUTTER_WIDTH / 2 + 0.005), 0.02, -bLen / 2)
          .setFriction(0)
          .setFrictionCombineRule(R.CoefficientCombineRule.Min)
          .setRestitution(0.35),
      );
      bumper.setEnabled(false);
      this.bumperColliders.push(bumper);
    }
    // Pit floor and back cushion.
    const pitLen = PIN_DECK_END_Z - PIT_END_Z;
    const pitHalfW = HALF_WIDTH + GUTTER_WIDTH + 0.1;
    this.fixed(
      R.ColliderDesc.cuboid(pitHalfW, SLAB, pitLen / 2 + 0.2)
        .setTranslation(0, -PIT_DEPTH - SLAB, (PIN_DECK_END_Z + PIT_END_Z) / 2)
        .setFriction(0.9)
        .setRestitution(0.05),
    );
    this.fixed(
      R.ColliderDesc.cuboid(pitHalfW, 0.8, 0.3)
        .setTranslation(0, 0.4, PIT_END_Z - 0.3)
        .setFriction(0.9)
        .setRestitution(0.05),
    );
  }

  setTopography(t: LaneTopography) {
    this.topography = t;
  }

  setBumpers(on: boolean) {
    for (const c of this.bumperColliders) c.setEnabled(on);
  }

  private removeBall() {
    if (this.ball) {
      this.handles.delete(this.ball.handle);
      this.world.removeRigidBody(this.ball);
    }
    this.ball = null;
  }

  private clearPins() {
    for (let i = 0; i < 10; i++) {
      const p = this.pins[i];
      if (p) {
        this.handles.delete(p.handle);
        this.world.removeRigidBody(p);
      }
      this.pins[i] = null;
    }
  }

  /** Full rack of ten. */
  static fullRack(): PinPlacement[] {
    return PIN_SPOTS.map((s, i) => ({ num: i + 1, x: s.x, z: s.z }));
  }

  /** Sets the pins for the next ball. */
  setPins(placements: PinPlacement[]) {
    this.removeBall();
    this.clearPins();
    const R = this.R;
    const hull = pinHullPoints();
    for (const p of placements) {
      const body = this.world.createRigidBody(
        // Pins start awake: pins created asleep become unstable when they wake
        // (see test/pins.test.ts).
        R.RigidBodyDesc.dynamic().setTranslation(p.x, DECK_TOP, p.z).setCcdEnabled(true).setAngularDamping(0.05),
      );
      const desc = pinColliderDesc(R, hull).setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(40);
      this.world.createCollider(desc, body);
      this.pins[p.num - 1] = body;
      this.handles.set(body.handle, 'pin');
    }
    this.resetShotState();
  }

  private resetShotState() {
    this.time = 0;
    this.reachedPinsAt = null;
    this.analysis = { maxOut: -Infinity, maxOutZ: 0 };
    this.path = [];
    this.stepCount = 0;
    this.ballGone = false;
    this.throwParams = null;
  }

  /** Releases the ball. */
  throwBall(t: ThrowParams) {
    this.removeBall();
    this.resetShotState();
    this.throwParams = t;
    const R = this.R;
    this.ballSpec = getBall(t.ballId);
    this.ballSetup = t.equipment ?? {};
    this.grip = ballGrip(this.ballSpec, this.ballSetup);
    const m = ballMass(this.ballSpec.weightLb);
    const I = m * (this.ballSpec.rg * IN) ** 2;
    const s = releaseState(t);
    const body = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(s.position.x, s.position.y, s.position.z)
        .setLinvel(s.linvel.x, s.linvel.y, s.linvel.z)
        .setAngvel(s.angvel)
        .setCcdEnabled(true)
        .setCanSleep(false),
    );
    this.world.createCollider(
      R.ColliderDesc.ball(BALL_RADIUS)
        .setMassProperties(m, { x: 0, y: 0, z: 0 }, { x: I, y: I, z: I }, IDENTITY)
        .setFriction(0.12)
        .setRestitution(0.6)
        .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(5),
      body,
    );
    this.ball = body;
    this.handles.set(body.handle, 'ball');
    this.analysis.launchSpeedMph = t.speedMph;
    this.analysis.revRpm = t.revRpm;
    this.analysis.gutter = false;
  }

  /**
   * The heart of the ball motion. At the contact patch the ball's surface
   * slides relative to the lane until it is rolling. Friction opposes that
   * slide, and how much friction depends on the oil under the ball and the
   * ball's coverstock. Sliding friction both slows the ball down and turns
   * its side rotation into hook: skid, then hook, then roll.
   */
  private applyLaneFriction() {
    const b = this.ball;
    if (!b) return;
    const p = b.translation();
    if (Math.abs(p.x) > HALF_WIDTH || p.z < PIN_DECK_END_Z || p.z > 0.2) return;
    if (p.y > BALL_RADIUS + 0.004) return; // in the air
    const v = b.linvel();
    const w = b.angvel();
    // Contact point velocity: v + w x r, with r = (0, -R, 0).
    const sx = v.x + w.y * 0 - w.z * -BALL_RADIUS;
    const sz = v.z + w.x * -BALL_RADIUS - w.y * 0;
    const slip = Math.hypot(sx, sz);

    const m = ballMass(this.ballSpec.weightLb);
    const I = m * (this.ballSpec.rg * IN) ** 2;
    const grip = this.grip;
    const cover = oilCoverage(oilAt(this.oil, p.x, p.z));
    const mu = LANE_PHYSICS.muDry * grip.dry * (1 - cover) + LANE_PHYSICS.muOil * grip.oil * cover;

    let jx = 0;
    let jz = 0;
    if (slip > 1e-4) {
      // Impulse that would stop the slide completely this step.
      const k = 1 / m + (BALL_RADIUS * BALL_RADIUS) / I;
      const maxJ = slip / k;
      const J = Math.min(mu * m * G * SIM_DT, maxJ);
      jx = (-sx / slip) * J;
      jz = (-sz / slip) * J;
    }
    // Rolling resistance: a small force that slows a rolling ball.
    const speed = Math.hypot(v.x, v.z);
    if (speed > 0.01) {
      const rr = LANE_PHYSICS.rollingResistance * m * G * SIM_DT;
      jx -= (v.x / speed) * rr;
      jz -= (v.z / speed) * rr;
    }
    // Lane topography: gravity along the slope across the lane.
    const slope = slopeAt(this.topography, p.x, p.z);
    const jSlope = -m * G * slope * SIM_DT;
    b.applyImpulse({ x: jx + jSlope, y: 0, z: jz }, true);
    // Torque from the friction at the contact point: r x J, r = (0, -R, 0).
    b.applyTorqueImpulse({ x: -BALL_RADIUS * jz, y: 0, z: BALL_RADIUS * jx }, true);

    // Bookkeeping for the shot analysis.
    if (this.analysis.rollFt == null && slip < 0.08 && p.z < -3) this.analysis.rollFt = -p.z / FT;
  }

  /** Advances the simulation by one fixed step. */
  step() {
    this.applyLaneFriction();
    this.world.step(this.eventQueue);
    this.time += SIM_DT;
    this.stepCount++;
    this.eventQueue.drainContactForceEvents((e) => {
      if (!this.onImpact) return;
      const a = this.handles.get(this.world.getCollider(e.collider1())?.parent()?.handle ?? -1);
      const c = this.handles.get(this.world.getCollider(e.collider2())?.parent()?.handle ?? -1);
      if (!a || !c) return;
      const kind = a === 'ball' || c === 'ball' ? 'ball-pin' : 'pin-pin';
      this.onImpact(kind, e.maxForceMagnitude());
    });
    this.track();
  }

  private track() {
    const b = this.ball;
    if (!b || !this.throwParams) return;
    const p = b.translation();
    const v = b.linvel();
    const hand = this.throwParams.hand;
    const outward = hand === 'right' ? p.x : -p.x;
    const handBoard = (x: number) => (hand === 'right' ? xToBoard(x) : xToBoard(-x));

    if (this.stepCount % 4 === 0 && p.z > HEADPIN_Z && p.z < 0) this.path.push({ x: p.x, y: p.y, z: p.z });
    if (this.analysis.boardAtArrows === undefined && p.z <= -15 * FT) this.analysis.boardAtArrows = handBoard(p.x);
    if (p.z > HEADPIN_Z && p.z < -3 * FT && outward > this.analysis.maxOut) {
      this.analysis.maxOut = outward;
      this.analysis.maxOutZ = p.z;
    }
    // Gutter: the ball left the lane bed before the pins.
    if (!this.analysis.gutter && this.reachedPinsAt === null && Math.abs(p.x) > HALF_WIDTH + 0.01 && p.y < BALL_RADIUS - 0.01) {
      this.analysis.gutter = true;
      // Record which side it went in on (board < 1 = hand side, > 39 = far side).
      this.analysis.boardAtPins = handBoard(p.x);
    }
    if (this.reachedPinsAt === null && p.z <= HEADPIN_Z + 0.3) {
      this.reachedPinsAt = this.time;
      this.analysis.impactSpeedMph = toMph(Math.hypot(v.x, v.z));
      this.analysis.boardAtPins = handBoard(p.x);
      // Measured 0.3 m before the head pin, so pin contact has not yet changed it.
      // Entry angle: positive when the ball is moving inward (hooking towards the pocket).
      const inward = hand === 'right' ? -v.x : v.x;
      this.analysis.entryAngleDeg = (Math.atan2(inward, -v.z) * 180) / Math.PI;
    }
    // Ball in the pit: take it out of the world.
    if (!this.ballGone && (p.y < -PIT_DEPTH + BALL_RADIUS + 0.05 || p.z < PIT_END_Z + 0.2) && p.z < PIN_DECK_END_Z) {
      this.ballGone = true;
    }
    // Safety net: a ball that somehow left the world ends the shot now.
    if (p.y < OUT_OF_WORLD_Y && this.reachedPinsAt === null) this.reachedPinsAt = this.time;
    // Ball stopped dead on the lane (too slow): end the shot.
    if (this.reachedPinsAt === null && this.time > 1 && Math.hypot(v.x, v.z) < 0.05) this.reachedPinsAt = this.time;
  }

  /** True once the ball has reached the pins and everything has stopped moving (or time ran out). */
  isSettled(): boolean {
    if (this.time > 14) return true;
    if (this.reachedPinsAt === null) return false;
    const since = this.time - this.reachedPinsAt;
    if (since > 5) return true;
    if (since < 1.2) return false;
    for (const p of this.pins) {
      if (!p || p.isSleeping()) continue;
      if (p.translation().y < -PIT_DEPTH + 0.3) continue; // in the pit, doesn't matter
      const lv = p.linvel();
      const av = p.angvel();
      if (Math.hypot(lv.x, lv.y, lv.z) > 0.03 || Math.hypot(av.x, av.y, av.z) > 0.15) return false;
    }
    return true;
  }

  ballPose(): BodyPose | null {
    if (!this.ball) return null;
    return { position: this.ball.translation(), rotation: this.ball.rotation() };
  }

  ballVelocity(): Vec3 | null {
    return this.ball ? this.ball.linvel() : null;
  }

  ballHasReachedPins() {
    return this.reachedPinsAt !== null;
  }

  pinPoses(): (BodyPose | null)[] {
    return this.pins.map((p) => (p ? { position: p.translation(), rotation: p.rotation() } : null));
  }

  /** Is pin (1-based) still standing on the deck? */
  isPinStanding(num: number): boolean {
    const p = this.pins[num - 1];
    if (!p) return false;
    const t = p.translation();
    const q = p.rotation();
    // y component of the pin's up axis.
    const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
    if (upY < 0.85) return false;
    if (t.y < -0.02 || t.y > 0.05) return false; // fell into the gutter/pit or is on something
    if (Math.abs(t.x) > HALF_WIDTH) return false;
    if (t.z < PIN_DECK_END_Z || t.z > PIN_DECK_START_Z + 0.3) return false;
    return true;
  }

  result(): ShotResult {
    const standing: number[] = [];
    const placements: PinPlacement[] = [];
    for (let n = 1; n <= 10; n++) {
      if (this.isPinStanding(n)) {
        standing.push(n);
        const t = this.pins[n - 1]!.translation();
        placements.push({ num: n, x: t.x, z: t.z });
      }
    }
    const hand = this.throwParams?.hand ?? 'right';
    const a = this.analysis;
    const maxOutX = hand === 'right' ? a.maxOut : -a.maxOut;
    const analysis: ShotAnalysis = {
      launchSpeedMph: a.launchSpeedMph ?? 0,
      impactSpeedMph: a.impactSpeedMph ?? 0,
      revRpm: a.revRpm ?? 0,
      boardAtArrows: a.boardAtArrows ?? 0,
      breakpointBoard: Number.isFinite(maxOutX) ? (hand === 'right' ? xToBoard(maxOutX) : xToBoard(-maxOutX)) : 0,
      breakpointFt: -a.maxOutZ / FT,
      rollFt: a.rollFt ?? null,
      entryAngleDeg: a.entryAngleDeg ?? 0,
      boardAtPins: a.boardAtPins ?? 0,
      gutter: a.gutter ?? false,
    };
    return { standing, placements, analysis, path: this.path };
  }

  /**
   * Rolls the ball with no pins on the deck and stops as soon as it reaches
   * the pins (or the gutter). Much faster than a full shot; used to find lines.
   */
  simulateToPins(t: ThrowParams): ShotAnalysis {
    this.setPins([]);
    this.throwBall(t);
    while (!this.ballHasReachedPins() && this.time < 14) {
      this.step();
      if (this.analysis.gutter) break;
    }
    return this.result().analysis;
  }

  /**
   * Rolls a ball straight into the rack from just in front of the head pin,
   * in a full roll, so pin action can be tested without the lane. `board` is
   * where the ball centre crosses the head pin line (hand-relative) and
   * `entryAngleDeg` is the angle towards the pocket.
   */
  simulatePinHit(opts: { board: number; entryAngleDeg: number; speedMph: number; hand?: Hand; ballId?: string }): ShotResult {
    const hand = opts.hand ?? 'right';
    this.setPins(LaneSim.fullRack());
    const t: ThrowParams = {
      hand,
      ballId: opts.ballId ?? 'hybrid-benchmark',
      laydownBoard: opts.board,
      targetBoard: opts.board,
      speedMph: opts.speedMph,
      revRpm: 0,
      axisRotationDeg: 0,
      axisTiltDeg: 0,
      launchErrorDeg: 0,
    };
    this.throwBall(t);
    const b = this.ball!;
    const back = 1.2; // start this far in front of the head pin
    const a = (opts.entryAngleDeg * Math.PI) / 180;
    const inward = hand === 'right' ? -1 : 1; // inward = towards the far side
    const x = handBoardToX(opts.board, hand) - inward * Math.tan(a) * back;
    const speed = opts.speedMph * MPH;
    const v = { x: inward * Math.sin(a) * speed, y: 0, z: -Math.cos(a) * speed };
    b.setTranslation({ x, y: BALL_RADIUS, z: HEADPIN_Z + back }, true);
    b.setLinvel(v, true);
    // Rolling: w x (0,-R,0) = -v  =>  w = (v.z / R, 0, -v.x / R)... (see releaseState)
    b.setAngvel({ x: v.z / BALL_RADIUS, y: 0, z: -v.x / BALL_RADIUS }, true);
    while (!this.isSettled()) this.step();
    return this.result();
  }

  /** Runs a whole shot without rendering (tests, tuning, server verification). */
  simulateShot(t: ThrowParams): ShotResult {
    this.throwBall(t);
    while (!this.isSettled()) this.step();
    return this.result();
  }

  get laneWidth() {
    return LANE_WIDTH;
  }

  static pinHeight() {
    return PIN_HEIGHT;
  }
}
