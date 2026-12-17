/**
 * Deterministic maths for the simulation.
 *
 * JavaScript only guarantees exact, identical results for + - * / and
 * Math.sqrt (and abs/min/max/floor/round...). Math.sin, cos, exp, atan2,
 * hypot, pow and friends may differ in the last bit between browsers (and
 * between a browser and Node). Pin action is chaotic, so one bit is enough
 * to knock down a different pin. The server replays every throw to check the
 * score, so the simulation must give bit-identical results everywhere.
 *
 * These are the classic fdlibm algorithms (the ones Java's StrictMath uses),
 * written with only the exact operations above. Accuracy is within a couple
 * of units in the last place, far beyond what a bowling game needs; what
 * matters is that every engine computes exactly the same bits.
 *
 * Constants: fdlibm 5.3 (Sun Microsystems), s_sin.c/k_sin.c/k_cos.c,
 * s_atan.c, e_exp.c, e_log.c.
 */

// ---- sin / cos -------------------------------------------------------------

const INV_PIO2 = 6.36619772367581382433e-1;
const PIO2_1 = 1.57079632673412561417; // first 33 bits of pi/2
const PIO2_1T = 6.07710050650619224932e-11; // pi/2 - PIO2_1

function kSin(x: number): number {
  const z = x * x;
  const v = z * x;
  const r =
    8.33333333332248946124e-3 +
    z * (-1.98412698298579493134e-4 + z * (2.75573137070700676789e-6 + z * (-2.50507602534068634195e-8 + z * 1.58969099521155010221e-10)));
  return x + v * (-1.66666666666666324348e-1 + z * r);
}

function kCos(x: number): number {
  const z = x * x;
  const r =
    z *
    (4.16666666666666019037e-2 +
      z *
        (-1.38888888888741095749e-3 +
          z *
            (2.48015872894767294178e-5 +
              z * (-2.75573143513906633035e-7 + z * (2.0875723212981748279e-9 + z * -1.13596475577881948265e-11)))));
  const hz = 0.5 * z;
  const w = 1 - hz;
  return w + (1 - w - hz + z * r);
}

/** Reduces x to r in [-pi/4, pi/4] with x = r + n * pi/2 (n mod 4). Fine for |x| < 1e6. */
function reduce(x: number): [number, number] {
  const k = Math.round(x * INV_PIO2);
  const r = x - k * PIO2_1 - k * PIO2_1T;
  return [r, ((k % 4) + 4) % 4];
}

export function dsin(x: number): number {
  if (!Number.isFinite(x)) return NaN;
  const [r, n] = reduce(x);
  switch (n) {
    case 0:
      return kSin(r);
    case 1:
      return kCos(r);
    case 2:
      return -kSin(r);
    default:
      return -kCos(r);
  }
}

export function dcos(x: number): number {
  if (!Number.isFinite(x)) return NaN;
  const [r, n] = reduce(x);
  switch (n) {
    case 0:
      return kCos(r);
    case 1:
      return -kSin(r);
    case 2:
      return -kCos(r);
    default:
      return kSin(r);
  }
}

export function dtan(x: number): number {
  return dsin(x) / dcos(x);
}

// ---- atan / atan2 / acos ---------------------------------------------------

const ATAN_HI = [4.63647609000806093515e-1, 7.85398163397448278999e-1, 9.82793723247329054082e-1, 1.570796326794896558];
const ATAN_LO = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17];
const AT = [
  3.33333333333329318027e-1, -1.99999999998764832476e-1, 1.42857142725034663711e-1, -1.1111110405462355788e-1, 9.09088713343650656196e-2,
  -7.69187620504482999495e-2, 6.66107313738753120669e-2, -5.83357013379057348645e-2, 4.97687799461593236017e-2, -3.6531572744216915527e-2,
  1.62858201153657823623e-2,
];
const PI = 3.141592653589793116;
const PI_LO = 1.2246467991473532e-16;
const PIO2 = 1.570796326794896558;

export function datan(x: number): number {
  if (Number.isNaN(x)) return NaN;
  const neg = x < 0;
  let a = neg ? -x : x;
  if (a >= 7.3786976294838206464e19) return neg ? -PIO2 : PIO2; // 2^66
  let id: number;
  if (a < 0.4375) id = -1;
  else if (a < 1.1875) {
    if (a < 0.6875) {
      id = 0;
      a = (2 * a - 1) / (2 + a);
    } else {
      id = 1;
      a = (a - 1) / (a + 1);
    }
  } else if (a < 2.4375) {
    id = 2;
    a = (a - 1.5) / (1 + 1.5 * a);
  } else {
    id = 3;
    a = -1 / a;
  }
  const z = a * a;
  const w = z * z;
  const s1 = z * (AT[0] + w * (AT[2] + w * (AT[4] + w * (AT[6] + w * (AT[8] + w * AT[10])))));
  const s2 = w * (AT[1] + w * (AT[3] + w * (AT[5] + w * (AT[7] + w * AT[9]))));
  const r = id < 0 ? a - a * (s1 + s2) : ATAN_HI[id] - (a * (s1 + s2) - ATAN_LO[id] - a);
  return neg ? -r : r;
}

export function datan2(y: number, x: number): number {
  if (Number.isNaN(x) || Number.isNaN(y)) return NaN;
  if (x === 0) return y > 0 ? PIO2 : y < 0 ? -PIO2 : 0;
  if (y === 0) return x > 0 ? 0 : PI;
  const t = datan(Math.abs(y / x));
  if (x > 0) return y > 0 ? t : -t;
  const r = PI - (t - PI_LO);
  return y > 0 ? r : -r;
}

export function dacos(x: number): number {
  if (Number.isNaN(x) || x > 1 || x < -1) return NaN;
  return datan2(Math.sqrt((1 - x) * (1 + x)), x);
}

// ---- exp / log / pow -------------------------------------------------------

const LN2_HI = 6.9314718036912381649e-1;
const LN2_LO = 1.90821492927058770002e-10;
const INV_LN2 = 1.442695040888963387;

/** 2^k exactly, for integer k in the normal range. */
function pow2(k: number): number {
  let r = 1;
  let b = k < 0 ? 0.5 : 2;
  let n = k < 0 ? -k : k;
  while (n > 0) {
    if (n & 1) r *= b;
    b *= b;
    n >>= 1;
  }
  return r;
}

export function dexp(x: number): number {
  if (Number.isNaN(x)) return NaN;
  if (x > 709.78) return Infinity;
  if (x < -708) return 0; // below the normal range: treated as zero, identically everywhere
  const k = Math.round(x * INV_LN2);
  const hi = x - k * LN2_HI;
  const lo = k * LN2_LO;
  const r = hi - lo;
  const t = r * r;
  const c =
    r -
    t *
      (1.66666666666666019037e-1 +
        t *
          (-2.77777777770155933842e-3 + t * (6.61375632143793436117e-5 + t * (-1.6533902205465251539e-6 + t * 4.13813679705723846039e-8))));
  const y = 1 - (lo - (r * c) / (2 - c) - hi);
  return y * pow2(k);
}

const view = new DataView(new ArrayBuffer(8));
const SQRT2 = 1.41421356237309514547;

export function dlog(x: number): number {
  if (Number.isNaN(x) || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return Infinity;
  // Subnormal: scale into the normal range by 2^54 first, and take 54 off the exponent.
  const subnormal = x < 2.2250738585072014e-308;
  if (subnormal) x *= 18014398509481984;
  // x = 2^k * m with m in [1, 2), read from the bits.
  view.setFloat64(0, x);
  const hi = view.getUint32(0);
  let k = ((hi >>> 20) & 0x7ff) - 1023;
  view.setUint32(0, (hi & 0x000fffff) | 0x3ff00000);
  let m = view.getFloat64(0);
  if (subnormal) k -= 54;
  if (m > SQRT2) {
    m *= 0.5;
    k += 1;
  }
  const f = m - 1;
  const s = f / (2 + f);
  const z = s * s;
  const w = z * z;
  const t1 = w * (3.999999999940941908e-1 + w * (2.222219843214978396e-1 + w * 1.531383769920937332e-1));
  const t2 = z * (6.66666666666673513e-1 + w * (2.857142874366239149e-1 + w * (1.818357216161805012e-1 + w * 1.479819860511658591e-1)));
  const R = t2 + t1;
  const hfsq = 0.5 * f * f;
  return k * LN2_HI - (hfsq - (s * (hfsq + R) + k * LN2_LO) - f);
}

/** a^b for a > 0. */
export function dpow(a: number, b: number): number {
  if (b === 0) return 1;
  if (a === 1) return 1;
  return dexp(b * dlog(a));
}

/** Length of a vector (Math.hypot isn't exactly specified). */
export function dhypot(x: number, y: number, z = 0): number {
  return Math.sqrt(x * x + y * y + z * z);
}
