import RAPIER from '@dimforge/rapier3d-deterministic-compat';
import { getBall, type BallSetup, type BallSpec } from './balls';
import { soakedCover } from './wear';
import { BallBody, coreOrientation, principalInertia } from './ballDynamics';
import { COVER_PHYSICS, CONTACT, contactFriction, LANE_SURFACES, type LaneSurface } from './contact';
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
import { oilAt, type OilGrid } from './oil';
import { BALL_RADIUS, ballMass, handBoardToX, releaseState, type ThrowParams, type Vec3 } from './throw';
import type { Hand } from './bowler';
import { FT, G, IN, MPH, toMph } from './units';
import { datan2, dcos, dhypot, dsin, dtan } from './dmath';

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
  /** Total track flare on the lane, in inches of cover (how far the track migrated). */
  flareIn: number;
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
      pts.push(dcos(a) * r * IN, h * IN, dsin(a) * r * IN);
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
      .setFriction(PIN_CONTACT.pinFriction)
      .setFrictionCombineRule(R.CoefficientCombineRule.Max)
      .setRestitution(PIN_CONTACT.pinRestitution)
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
/**
 * Contact constants for the pin deck. Calibrated against USBC's ramp data
 * (see usbcCarry.ts and scripts/tuneCarry.ts). Mutable only so the tuning
 * script can try values; the game never changes them.
 */
export const PIN_CONTACT = {
  /** Friction of pins against the deck, each other and the ball ("Max" rule). */
  pinFriction: 0.35,
  /** Pin restitution (pin-pin contacts use it as is; ball-pin averages with the ball's). */
  pinRestitution: 0.4,
  ballRestitution: 0.7,
};

/**
 * One lane: the physics world, the ball and the pins. Pure simulation, no
 * rendering, so it can also run headless (tests, and later server-side score
 * verification).
 */
export class LaneSim {
  /** Rebuilt before every ball (see setPins), so read it fresh rather than keeping it. */
  world: RAPIER.World;
  private R: Rapier;
  private pins: (RAPIER.RigidBody | null)[] = new Array(10).fill(null);
  private ball: RAPIER.RigidBody | null = null;
  private ballSpec: BallSpec = getBall('');
  private ballSetup: BallSetup = {};
  /** The ball while it is on the lane (our own rigid-body dynamics). */
  private body: BallBody | null = null;
  private laneSurface: LaneSurface = LANE_SURFACES.synthetic;
  private topography: LaneTopography = FLAT;
  private flareIn = 0;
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
    this.world = this.newWorld();
    this.eventQueue = new R.EventQueue(true);
    this.buildLane();
  }

  private newWorld() {
    const w = new this.R.World({ x: 0, y: -G, z: 0 });
    w.timestep = SIM_DT;
    w.numSolverIterations = 8;
    return w;
  }

  /**
   * Starts a brand-new physics world. Rapier is deterministic for the same
   * sequence of calls on a fresh world, but its internal state (contact
   * caches, island order, handle reuse) depends on everything simulated
   * before. Rebuilding before every ball makes each ball's outcome depend
   * only on the ball itself, the pins and the lane, so the server can replay
   * any single ball and get the same pins.
   */
  private rebuildWorld() {
    this.world.free();
    this.world = this.newWorld();
    this.handles.clear();
    this.bumperColliders = [];
    this.ball = null;
    this.body = null;
    this.pins.fill(null);
    this.buildLane();
    for (const c of this.bumperColliders) c.setEnabled(this.bumpersOn);
  }

  /** Frees the physics engine's memory. The sim can't be used afterwards. */
  dispose() {
    this.world.free();
    this.eventQueue.free();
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

  setLaneSurface(surface: LaneSurface) {
    this.laneSurface = surface;
  }

  private bumpersOn = false;

  setBumpers(on: boolean) {
    this.bumpersOn = on;
    for (const c of this.bumperColliders) c.setEnabled(on);
  }

  private removeBall() {
    this.body = null;
    if (this.ball) {
      this.handles.delete(this.ball.handle);
      this.world.removeRigidBody(this.ball);
    }
    this.ball = null;
  }

  /** Full rack of ten. */
  static fullRack(): PinPlacement[] {
    return PIN_SPOTS.map((s, i) => ({ num: i + 1, x: s.x, z: s.z }));
  }

  /** Sets the pins for the next ball. */
  setPins(placements: PinPlacement[]) {
    this.rebuildWorld();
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
    this.flareIn = 0;
  }

  /** Releases the ball. */
  throwBall(t: ThrowParams) {
    this.removeBall();
    this.resetShotState();
    this.throwParams = t;
    this.ballSpec = getBall(t.ballId);
    this.ballSetup = t.equipment ?? {};
    const m = ballMass(this.ballSpec.weightLb);
    const s = releaseState(t);
    // The spin axis at release passes through the bowler's PAP; the layout
    // places the core relative to it.
    const w = s.angvel;
    const wl = dhypot(w.x, w.y, w.z);
    const axis = wl > 1e-6 ? { x: w.x / wl, y: w.y / wl, z: w.z / wl } : { x: -1, y: 0, z: 0 };
    const travel = s.linvel;
    this.body = new BallBody({
      pos: s.position,
      vel: s.linvel,
      angVel: s.angvel,
      q: coreOrientation(axis, travel, this.ballSetup.layout, 4.25, t.hand),
      massKg: m,
      radius: BALL_RADIUS,
      inertia: principalInertia(this.ballSpec, m),
    });
    this.analysis.launchSpeedMph = t.speedMph;
    this.analysis.revRpm = t.revRpm;
    this.analysis.gutter = false;
  }

  /**
   * Hands the ball over to the physics engine for the pin deck, gutters and
   * pit, carrying over its full state: position, velocity, spin, orientation
   * and inertia.
   */
  private handOff() {
    const b = this.body!;
    this.flareIn = b.flareInches();
    const R = this.R;
    const [i1, i2, i3] = principalInertia(this.ballSpec, b.m);
    const body = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(b.pos.x, b.pos.y, b.pos.z)
        .setRotation(b.q)
        .setLinvel(b.vel.x, b.vel.y, b.vel.z)
        .setAngvel(b.angVel())
        .setCcdEnabled(true)
        .setCanSleep(false),
    );
    this.world.createCollider(
      R.ColliderDesc.ball(BALL_RADIUS)
        .setMassProperties(b.m, { x: 0, y: 0, z: 0 }, { x: i1, y: i2, z: i3 }, IDENTITY)
        .setFriction(0.12)
        .setRestitution(PIN_CONTACT.ballRestitution)
        .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(5),
      body,
    );
    this.ball = body;
    this.handles.set(body.handle, 'ball');
    this.body = null;
  }

  /** Substeps per physics step for the ball's own dynamics. */
  private static readonly SUBSTEPS = 4;

  /**
   * The heart of the ball motion, while the ball is on the lane. At the
   * contact patch the cover slides over the lane until the ball rolls.
   * Friction opposes the slide; how much depends on the oil film between
   * lane and cover (lane oil plus oil the ball has picked up), the cover's
   * roughness and chemistry, and the lane surface. The same friction slows
   * the ball, turns side rotation into hook, and, through the core's
   * lopsided inertia, makes the spin axis migrate (track flare).
   */
  private stepBall() {
    const b = this.body!;
    const cover = soakedCover(COVER_PHYSICS[this.ballSpec.coverstock], this.ballSetup.soak ?? 0);
    const grit = this.ballSetup.grit ?? this.ballSpec.grit;
    const h = SIM_DT / LaneSim.SUBSTEPS;
    for (let k = 0; k < LaneSim.SUBSTEPS; k++) {
      const p = b.pos;
      // Gravity holds the ball on the lane; the lane holds it up.
      b.vel = { x: b.vel.x, y: 0, z: b.vel.z };
      b.pos = { x: p.x, y: BALL_RADIUS, z: p.z };
      const patch = b.contactPatch();
      const laneOil = p.z <= 0 ? oilAt(this.oil, p.x, p.z) : 0;
      const ballOil = b.surfaceOil[patch];
      const mu = contactFriction({ laneOil, ballOil, cover, grit, surface: this.laneSurface });
      const slip = b.applyContactFriction(mu, b.m * G * h);
      // The patch and the lane share oil while they touch.
      b.surfaceOil[patch] += CONTACT.transferPerStep * (laneOil * this.laneSurface.oilHold - ballOil);
      if (p.z < -0.05) b.touched[patch] = 1;
      // Rolling resistance and the lane's slope (topography).
      const speed = dhypot(b.vel.x, b.vel.z);
      let jx = 0;
      let jz = 0;
      if (speed > 0.01) {
        const rr = CONTACT.rollingResistance * b.m * G * h;
        jx -= (b.vel.x / speed) * rr;
        jz -= (b.vel.z / speed) * rr;
      }
      jx -= b.m * G * slopeAt(this.topography, p.x, p.z) * h;
      b.vel = { x: b.vel.x + jx / b.m, y: 0, z: b.vel.z + jz / b.m };
      if (this.analysis.rollFt == null && slip < 0.08 && p.z < -3) this.analysis.rollFt = -p.z / FT;
      // Bumpers: bounce off the rail above the gutter.
      if (this.bumpersOn && Math.abs(b.pos.x) + BALL_RADIUS > HALF_WIDTH + 0.01 && Math.sign(b.vel.x) === Math.sign(b.pos.x)) {
        b.vel = { x: -0.35 * b.vel.x, y: 0, z: b.vel.z };
      }
      b.integrate(h);
    }
    // Oil on the cover soaks in over time (reactive resin soaks fastest).
    const keep = 1 - cover.absorbPerSecond * SIM_DT;
    for (let i = 0; i < b.surfaceOil.length; i++) b.surfaceOil[i] *= keep;
    // Off the lane (gutter) or at the pins: the physics engine takes over.
    if (Math.abs(b.pos.x) > HALF_WIDTH || b.pos.z <= HEADPIN_Z + 0.5) this.handOff();
  }

  /** Friction for the ball on the pin deck (after hand-off): dry, isotropic. */
  private applyDeckFriction() {
    const b = this.ball;
    if (!b) return;
    const p = b.translation();
    if (Math.abs(p.x) > HALF_WIDTH || p.z < PIN_DECK_END_Z || p.y > BALL_RADIUS + 0.004) return;
    const v = b.linvel();
    const w = b.angvel();
    const sx = v.x + BALL_RADIUS * w.z;
    const sz = v.z - BALL_RADIUS * w.x;
    const slip = dhypot(sx, sz);
    if (slip < 1e-4) return;
    const m = ballMass(this.ballSpec.weightLb);
    const rg = this.ballSpec.rg * IN;
    const I = m * rg * rg;
    const mu = soakedCover(COVER_PHYSICS[this.ballSpec.coverstock], this.ballSetup.soak ?? 0).muDry * this.laneSurface.dryFactor;
    const J = Math.min(mu * m * G * SIM_DT, slip / (1 / m + (BALL_RADIUS * BALL_RADIUS) / I));
    const jx = (-sx / slip) * J;
    const jz = (-sz / slip) * J;
    b.applyImpulse({ x: jx, y: 0, z: jz }, true);
    b.applyTorqueImpulse({ x: -BALL_RADIUS * jz, y: 0, z: BALL_RADIUS * jx }, true);
  }

  /** Advances the simulation by one fixed step. */
  step() {
    if (this.body) this.stepBall();
    else this.applyDeckFriction();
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
    if (!this.throwParams) return;
    const p = this.body ? this.body.pos : this.ball?.translation();
    const v = this.body ? this.body.vel : this.ball?.linvel();
    if (!p || !v) return;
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
      this.analysis.impactSpeedMph = toMph(dhypot(v.x, v.z));
      this.analysis.boardAtPins = handBoard(p.x);
      // Measured 0.3 m before the head pin, so pin contact has not yet changed it.
      // Entry angle: positive when the ball is moving inward (hooking towards the pocket).
      const inward = hand === 'right' ? -v.x : v.x;
      this.analysis.entryAngleDeg = (datan2(inward, -v.z) * 180) / Math.PI;
    }
    // Ball in the pit: take it out of the world.
    if (!this.ballGone && (p.y < -PIT_DEPTH + BALL_RADIUS + 0.05 || p.z < PIT_END_Z + 0.2) && p.z < PIN_DECK_END_Z) {
      this.ballGone = true;
    }
    // Safety net: a ball that somehow left the world ends the shot now.
    if (p.y < OUT_OF_WORLD_Y && this.reachedPinsAt === null) this.reachedPinsAt = this.time;
    // Ball stopped dead on the lane (too slow): end the shot.
    if (this.reachedPinsAt === null && this.time > 1 && dhypot(v.x, v.z) < 0.05) this.reachedPinsAt = this.time;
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
      if (dhypot(lv.x, lv.y, lv.z) > 0.03 || dhypot(av.x, av.y, av.z) > 0.15) return false;
    }
    return true;
  }

  ballPose(): BodyPose | null {
    if (this.body) return { position: { ...this.body.pos }, rotation: { ...this.body.q } };
    if (!this.ball) return null;
    return { position: this.ball.translation(), rotation: this.ball.rotation() };
  }

  ballVelocity(): Vec3 | null {
    if (this.body) return { ...this.body.vel };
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
      flareIn: this.body ? this.body.flareInches() : this.flareIn,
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
    this.handOff();
    const b = this.ball!;
    const back = 1.2; // start this far in front of the head pin
    const a = (opts.entryAngleDeg * Math.PI) / 180;
    const inward = hand === 'right' ? -1 : 1; // inward = towards the far side
    const x = handBoardToX(opts.board, hand) - inward * dtan(a) * back;
    const speed = opts.speedMph * MPH;
    const v = { x: inward * dsin(a) * speed, y: 0, z: -dcos(a) * speed };
    b.setTranslation({ x, y: BALL_RADIUS, z: HEADPIN_Z + back }, true);
    b.setLinvel(v, true);
    // Rolling: w x (0,-R,0) = -v  =>  w = (v.z / R, 0, -v.x / R)... (see releaseState)
    b.setAngvel({ x: v.z / BALL_RADIUS, y: 0, z: -v.x / BALL_RADIUS }, true);
    while (!this.isSettled()) this.step();
    return this.result();
  }

  /**
   * Runs up to `maxSteps` steps, stopping at the exact step the shot settles
   * (never past it). Returns whether it has settled. The game calls this a
   * few steps per frame; the server runs it to the end. Both end on the same
   * step whatever the frame rate, so the result is identical.
   */
  advance(maxSteps: number): boolean {
    for (let i = 0; i < maxSteps; i++) {
      if (this.isSettled()) return true;
      this.step();
    }
    return this.isSettled();
  }

  /** Runs a whole shot without rendering (tests, tuning, server verification). */
  simulateShot(t: ThrowParams): ShotResult {
    this.throwBall(t);
    this.advance(Infinity);
    return this.result();
  }

  get laneWidth() {
    return LANE_WIDTH;
  }

  static pinHeight() {
    return PIN_HEIGHT;
  }
}
