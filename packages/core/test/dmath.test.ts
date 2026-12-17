import { describe, expect, it } from 'vitest';
import { dacos, datan, datan2, dcos, dexp, dhypot, dlog, dpow, dsin, dtan } from '../src/dmath';

/** Relative (or, near zero, absolute) error. */
const err = (a: number, b: number) => Math.abs(a - b) / Math.max(1, Math.abs(b));

function sweep(lo: number, hi: number, n = 20_000) {
  const xs: number[] = [];
  for (let i = 0; i <= n; i++) xs.push(lo + ((hi - lo) * i) / n + (i % 7) * 1e-9);
  return xs;
}

describe('deterministic maths agrees with Math to ~1e-15', () => {
  it('sin, cos, tan', () => {
    for (const x of sweep(-50, 50)) {
      expect(err(dsin(x), Math.sin(x))).toBeLessThan(2e-15);
      expect(err(dcos(x), Math.cos(x))).toBeLessThan(2e-15);
    }
    for (const x of sweep(-1.5, 1.5)) expect(err(dtan(x), Math.tan(x))).toBeLessThan(1e-14);
    expect(dsin(0)).toBe(0);
    expect(dcos(0)).toBe(1);
  });

  it('atan, atan2, acos (all quadrants and edges)', () => {
    for (const x of sweep(-1e3, 1e3)) expect(err(datan(x), Math.atan(x))).toBeLessThan(2e-16 * 8);
    for (const a of sweep(-Math.PI, Math.PI, 4000)) {
      const [y, x] = [Math.sin(a) * 3.7, Math.cos(a) * 3.7];
      expect(err(datan2(y, x), Math.atan2(y, x))).toBeLessThan(2e-15);
    }
    expect(datan2(0, -1)).toBe(Math.PI);
    expect(datan2(1, 0)).toBe(Math.PI / 2);
    expect(datan2(0, 1)).toBe(0);
    for (const x of sweep(-0.999999, 0.999999)) expect(err(dacos(x), Math.acos(x))).toBeLessThan(4e-15);
    expect(dacos(1)).toBe(0);
    expect(dacos(-1)).toBe(Math.PI);
  });

  it('exp, log, pow', () => {
    for (const x of sweep(-700, 700)) expect(Math.abs(dexp(x) - Math.exp(x)) / Math.exp(x)).toBeLessThan(2e-15);
    for (const x of sweep(1e-300, 1e6)) expect(err(dlog(x), Math.log(x))).toBeLessThan(2e-15);
    for (const x of [1e-310, 5e-324, 2.2e-308]) expect(err(dlog(x), Math.log(x))).toBeLessThan(2e-15);
    for (const g of [360, 500, 1000, 1500, 2000, 3000, 4000, 5000]) expect(err(dpow(2000 / g, 0.6), (2000 / g) ** 0.6)).toBeLessThan(4e-15);
    expect(dexp(0)).toBe(1);
    expect(dlog(1)).toBe(0);
  });

  it('hypot', () => {
    expect(dhypot(3, 4)).toBe(5);
    expect(dhypot(1, 2, 2)).toBe(3);
  });
});
