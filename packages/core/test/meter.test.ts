import { describe, expect, it } from 'vitest';
import { METER_OVERRUN, powerToSpeed, releaseQuality, TimingMeter } from '../src/meter';

describe('timing meter', () => {
  it('runs click → power → release', () => {
    const m = new TimingMeter({ riseTime: 1, fallTime: 1 });
    expect(m.click()).toBe(false);
    expect(m.phase).toBe('power');
    m.update(0.75);
    expect(m.click()).toBe(false);
    expect(m.power).toBeCloseTo(0.75);
    expect(m.phase).toBe('release');
    m.update(0.7);
    expect(m.click()).toBe(true);
    const r = m.result()!;
    expect(r.power).toBeCloseTo(0.75);
    expect(r.releaseError).toBeCloseTo(0.05); // released early by 0.05
  });

  it('caps power at full when the top is reached', () => {
    const m = new TimingMeter({ riseTime: 1, fallTime: 1 });
    m.click();
    m.update(1.5);
    expect(m.phase).toBe('release');
    expect(m.power).toBe(1);
  });

  it('ends the swing as a late release when nobody clicks', () => {
    const m = new TimingMeter({ riseTime: 1, fallTime: 1 });
    m.click();
    m.update(0.5);
    m.click();
    let ended = false;
    for (let i = 0; i < 100 && !ended; i++) ended = m.update(0.02);
    expect(ended).toBe(true);
    expect(m.result()!.releaseError).toBe(-METER_OVERRUN);
  });

  it('ignores clicks after the swing is done', () => {
    const m = new TimingMeter();
    m.click();
    m.click();
    m.click();
    expect(m.click()).toBe(false);
    expect(m.phase).toBe('done');
  });
});

describe('release quality', () => {
  it('a perfect release barely misses', () => {
    const q = releaseQuality(0, 1);
    expect(q.rating).toBe('perfect');
    expect(q.launchErrorDeg).toBe(0);
    expect(q.revFactor).toBe(1);
  });

  it('early misses outward, late pulls inward, and bigger misses are worse', () => {
    const early = releaseQuality(0.1, 1);
    const late = releaseQuality(-0.1, 1);
    expect(early.launchErrorDeg).toBeGreaterThan(0);
    expect(late.launchErrorDeg).toBeLessThan(0);
    expect(early.rating).toBe('early');
    expect(late.rating).toBe('late');
    expect(Math.abs(releaseQuality(0.2, 1).launchErrorDeg)).toBeGreaterThan(Math.abs(early.launchErrorDeg));
    expect(releaseQuality(0.2, 1).revFactor).toBeLessThan(1);
  });

  it('a more accurate bowler is more forgiving', () => {
    expect(Math.abs(releaseQuality(0.08, 1.3).launchErrorDeg)).toBeLessThan(Math.abs(releaseQuality(0.08, 0.8).launchErrorDeg));
  });

  it('maps power onto the speed range', () => {
    expect(powerToSpeed(0, [12, 20])).toBe(12);
    expect(powerToSpeed(1, [12, 20])).toBe(20);
    expect(powerToSpeed(0.5, [12, 20])).toBe(16);
  });
});

describe('release miss size', () => {
  it('even the worst release is a bad shot, not an automatic gutter ball (≤ 1.5°)', () => {
    expect(Math.abs(releaseQuality(-METER_OVERRUN, 0.8).launchErrorDeg)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(releaseQuality(1, 0.8).launchErrorDeg)).toBeLessThanOrEqual(1.5);
  });
});
