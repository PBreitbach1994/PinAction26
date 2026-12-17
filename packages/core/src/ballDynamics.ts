import { type BallSpec, type Layout, DEFAULT_LAYOUT } from './balls';
import type { Quat } from './sim';
import type { Vec3 } from './throw';
import { IN } from './units';
import { dacos, dcos, dsin } from './dmath';

/**
 * Rigid-body dynamics for a bowling ball on the lane, integrated by hand
 * (only + - * / and sqrt) so every term is ours and visible:
 *
 *  - The ball has a full inertia tensor from its published RG, differential
 *    and intermediate differential (mass bias). The pin marks the low-RG axis.
 *  - The drilling layout sets where that core sits relative to the bowler's
 *    spin axis (the PAP) at release.
 *  - Angular momentum L changes only by friction torque at the contact patch;
 *    angular velocity is w = I_world^-1 L. With a lopsided core, w moves
 *    around inside the ball (axis migration), so the contact point traces new
 *    rings on the cover: track flare. Nothing about flare is scripted.
 *  - The ball's surface carries oil: each of ~400 patches picks oil up from
 *    the lane where it touches and slowly absorbs it into the cover. A ball
 *    that flares keeps rolling onto fresh, drier cover and grips harder,
 *    which is the real reason flare adds hook.
 */

export interface Mat3 {
  m: Float64Array; // row-major 3x3
}

/** Principal moments of inertia (kg m^2): low (pin axis), intermediate, high. */
export function principalInertia(ball: BallSpec, massKg: number): [number, number, number] {
  const rgLow = ball.rg * IN;
  const rgHigh = (ball.rg + ball.differential) * IN;
  const rgInt = ball.massBias != null ? (ball.rg + ball.differential - ball.massBias) * IN : rgHigh;
  return [massKg * rgLow * rgLow, massKg * rgInt * rgInt, massKg * rgHigh * rgHigh];
}

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const scale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const norm = (a: Vec3): Vec3 => scale(a, 1 / Math.sqrt(dot(a, a)));

/** Rotation matrix (row-major) from a unit quaternion (body -> world). */
export function quatToMat(q: Quat): number[] {
  const { x, y, z, w } = q;
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - z * w),
    2 * (x * z + y * w),
    2 * (x * y + z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z - x * w),
    2 * (x * z - y * w),
    2 * (y * z + x * w),
    1 - 2 * (x * x + y * y),
  ];
}

/** Quaternion from a rotation matrix whose columns are the body axes in world space. */
export function matToQuat(c0: Vec3, c1: Vec3, c2: Vec3): Quat {
  const m00 = c0.x,
    m01 = c1.x,
    m02 = c2.x;
  const m10 = c0.y,
    m11 = c1.y,
    m12 = c2.y;
  const m20 = c0.z,
    m21 = c1.z,
    m22 = c2.z;
  const tr = m00 + m11 + m22;
  let q: Quat;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = { w: 0.25 * s, x: (m21 - m12) / s, y: (m02 - m20) / s, z: (m10 - m01) / s };
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = { w: (m21 - m12) / s, x: 0.25 * s, y: (m01 + m10) / s, z: (m02 + m20) / s };
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = { w: (m02 - m20) / s, x: (m01 + m10) / s, y: 0.25 * s, z: (m12 + m21) / s };
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = { w: (m10 - m01) / s, x: (m02 + m20) / s, y: (m12 + m21) / s, z: 0.25 * s };
  }
  const n = Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
  return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
}

/**
 * Where the core sits at release. The spin axis (through the PAP) is `axis`.
 * The pin (low-RG axis) is `pinToPapIn` inches of arc from the PAP, and the
 * drill angle turns it around the PAP: 0 degrees puts it towards the top of
 * the ball as it leaves the hand, 90 degrees towards the direction of travel.
 */
export function coreOrientation(
  axis: Vec3,
  travel: Vec3,
  layout: Layout = DEFAULT_LAYOUT,
  radiusIn = 4.25,
  hand: 'right' | 'left' = 'right',
): Quat {
  // Work from the PAP direction, a true vector. The spin vector is a
  // pseudovector: in a mirror image it flips the other way, so a
  // left-hander's PAP is the opposite end of their spin vector. This makes a
  // lefty's ball the exact mirror image of a righty's.
  const a = scale(norm(axis), hand === 'right' ? 1 : -1);
  // Reference directions perpendicular to the axis: "up" and "forward".
  const upRaw = add({ x: 0, y: 1, z: 0 }, scale(a, -a.y));
  const up = dot(upRaw, upRaw) > 1e-9 ? norm(upRaw) : norm(cross(a, travel));
  // A left-hander's layout is the mirror image of a right-hander's, so the
  // drill angle turns the other way around the PAP.
  const fwd = scale(cross(up, a), hand === 'right' ? 1 : -1);
  const theta = layout.pinToPapIn / radiusIn; // arc length / radius
  const phi = (layout.drillAngleDeg * Math.PI) / 180;
  const sinT = dsin(theta);
  const pin = norm(add(scale(a, dcos(theta)), add(scale(up, sinT * dcos(phi)), scale(fwd, sinT * dsin(phi)))));
  // Intermediate (mass bias) axis: perpendicular to the pin, towards the spin
  // axis. If the pin sits on the axis (no offset), use "up" instead.
  const towardsAxis = add(a, scale(pin, -dot(a, pin)));
  const e2 = dot(towardsAxis, towardsAxis) > 1e-12 ? norm(towardsAxis) : norm(add(up, scale(pin, -dot(up, pin))));
  const e3 = cross(pin, e2);
  return matToQuat(pin, e2, e3);
}

/** Evenly spread points on a unit sphere (body frame), for the surface oil patches. */
export function fibonacciSphere(n: number): Float64Array {
  const pts = new Float64Array(n * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    const t = golden * i;
    pts[i * 3] = dcos(t) * r;
    pts[i * 3 + 1] = y;
    pts[i * 3 + 2] = dsin(t) * r;
  }
  return pts;
}

/**
 * Surface patches, symmetric under z -> -z in the ball's frame. A left-hander's
 * ball is the mirror image of a right-hander's, which in the ball's frame is
 * exactly that flip (the third principal axis reverses), so both hands see
 * the same cover.
 */
function mirroredPatches(n: number): Float64Array {
  const base = fibonacciSphere(n);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = base[i * 3],
      y = base[i * 3 + 1],
      z = base[i * 3 + 2];
    if (z > 1e-9) out.push(x, y, z, x, y, -z);
    else if (Math.abs(z) <= 1e-9) out.push(x, y, 0);
  }
  return new Float64Array(out);
}

const PATCHES = mirroredPatches(400);
export const SURFACE_PATCHES = PATCHES.length / 3;

/** The ball as a rigid body while it is on the lane. */
export class BallBody {
  pos: Vec3;
  vel: Vec3;
  /** Orientation, body -> world. Body axes are the principal axes (pin, intermediate, high). */
  q: Quat;
  /** Angular momentum in world space. */
  L: Vec3;
  readonly m: number;
  readonly r: number;
  readonly invI: [number, number, number];
  /** Oil on each surface patch (same units as the lane's oil grid). */
  readonly surfaceOil = new Float64Array(SURFACE_PATCHES);
  /** Patches that have touched the lane (for measuring track flare). */
  readonly touched = new Uint8Array(SURFACE_PATCHES);
  private R: number[];
  /** The spin axis at release, in body coordinates (for measuring flare). */
  private axis0: Vec3 | null = null;

  constructor(opts: { pos: Vec3; vel: Vec3; angVel: Vec3; q: Quat; massKg: number; radius: number; inertia: [number, number, number] }) {
    this.pos = { ...opts.pos };
    this.vel = { ...opts.vel };
    this.q = { ...opts.q };
    this.m = opts.massKg;
    this.r = opts.radius;
    this.invI = [1 / opts.inertia[0], 1 / opts.inertia[1], 1 / opts.inertia[2]];
    this.R = quatToMat(this.q);
    // L = R I R^T w
    const wb = this.toBody(opts.angVel);
    this.L = this.toWorld({ x: wb.x * opts.inertia[0], y: wb.y * opts.inertia[1], z: wb.z * opts.inertia[2] });
    const wl = Math.sqrt(dot(wb, wb));
    if (wl > 1e-9) this.axis0 = scale(wb, 1 / wl);
  }

  toBody(v: Vec3): Vec3 {
    const R = this.R;
    return { x: R[0] * v.x + R[3] * v.y + R[6] * v.z, y: R[1] * v.x + R[4] * v.y + R[7] * v.z, z: R[2] * v.x + R[5] * v.y + R[8] * v.z };
  }

  toWorld(v: Vec3): Vec3 {
    const R = this.R;
    return { x: R[0] * v.x + R[1] * v.y + R[2] * v.z, y: R[3] * v.x + R[4] * v.y + R[5] * v.z, z: R[6] * v.x + R[7] * v.y + R[8] * v.z };
  }

  /** Angular velocity in world space: w = R I^-1 R^T L. */
  angVel(): Vec3 {
    const Lb = this.toBody(this.L);
    return this.toWorld({ x: Lb.x * this.invI[0], y: Lb.y * this.invI[1], z: Lb.z * this.invI[2] });
  }

  /** Change in contact-point velocity per unit impulse along `dir` at offset r. */
  private response(r: Vec3, dir: Vec3): Vec3 {
    const torqueB = this.toBody(cross(r, dir));
    const dw = this.toWorld({ x: torqueB.x * this.invI[0], y: torqueB.y * this.invI[1], z: torqueB.z * this.invI[2] });
    return add(scale(dir, 1 / this.m), cross(dw, r));
  }

  applyImpulse(J: Vec3, at: Vec3) {
    this.vel = add(this.vel, scale(J, 1 / this.m));
    this.L = add(this.L, cross(at, J));
  }

  /**
   * Coulomb friction at the contact point (r = (0, -R, 0)) for one step.
   * If the impulse that would stop the slide is within mu*N*dt the ball
   * sticks (rolls); otherwise it slides with the full friction impulse.
   * Returns the slip speed before the impulse.
   */
  applyContactFriction(mu: number, normalImpulse: number): number {
    const r = { x: 0, y: -this.r, z: 0 };
    const w = this.angVel();
    const vc = add(this.vel, cross(w, r));
    const sx = vc.x;
    const sz = vc.z;
    const slip = Math.sqrt(sx * sx + sz * sz);
    if (slip < 1e-9) return 0;
    // 2x2 tangent-plane response matrix K: dv_c = K J.
    const kx = this.response(r, { x: 1, y: 0, z: 0 });
    const kz = this.response(r, { x: 0, y: 0, z: 1 });
    const a = kx.x,
      b = kz.x,
      c = kx.z,
      d = kz.z;
    const det = a * d - b * c;
    // Impulse that brings the contact point to rest: J = -K^-1 v_c.
    let jx = -(d * sx - b * sz) / det;
    let jz = -(-c * sx + a * sz) / det;
    const jStop = Math.sqrt(jx * jx + jz * jz);
    const jMax = mu * normalImpulse;
    if (jStop > jMax) {
      jx = (-sx / slip) * jMax;
      jz = (-sz / slip) * jMax;
    }
    this.applyImpulse({ x: jx, y: 0, z: jz }, r);
    return slip;
  }

  /** Advances position and orientation by dt (semi-implicit). */
  integrate(dt: number) {
    this.pos = add(this.pos, scale(this.vel, dt));
    const w = this.angVel();
    const q = this.q;
    // q' = 1/2 (w as a quaternion) * q
    const nq = {
      x: q.x + 0.5 * dt * (w.x * q.w + w.y * q.z - w.z * q.y),
      y: q.y + 0.5 * dt * (-w.x * q.z + w.y * q.w + w.z * q.x),
      z: q.z + 0.5 * dt * (w.x * q.y - w.y * q.x + w.z * q.w),
      w: q.w + 0.5 * dt * (-w.x * q.x - w.y * q.y - w.z * q.z),
    };
    const n = Math.sqrt(nq.x * nq.x + nq.y * nq.y + nq.z * nq.z + nq.w * nq.w);
    this.q = { x: nq.x / n, y: nq.y / n, z: nq.z / n, w: nq.w / n };
    this.R = quatToMat(this.q);
  }

  /** The surface patch touching the lane right now. */
  contactPatch(): number {
    // World down (0,-1,0) in body coordinates is minus the second row of R... use toBody.
    const d = this.toBody({ x: 0, y: -1, z: 0 });
    let best = 0;
    let bestDot = -2;
    for (let i = 0; i < SURFACE_PATCHES; i++) {
      const p = PATCHES[i * 3] * d.x + PATCHES[i * 3 + 1] * d.y + PATCHES[i * 3 + 2] * d.z;
      if (p > bestDot) {
        bestDot = p;
        best = i;
      }
    }
    return best;
  }

  /**
   * Track flare: how far the spin axis has migrated across the cover since
   * release, in inches of arc. (Each ring of oil a ball leaves is centred on
   * its axis, so this is the distance between the first and latest rings.)
   */
  flareInches(): number {
    if (!this.axis0) return 0;
    const w = this.toBody(this.angVel());
    const wl = Math.sqrt(dot(w, w));
    if (wl < 1e-9) return 0;
    // The axis is a line: compare both ends and take the nearer.
    const c = Math.min(1, Math.abs(dot(this.axis0, w) / wl));
    return dacos(c) * (this.r / 0.0254);
  }
}
