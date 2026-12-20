import { describe, expect, it } from 'vitest';
import { Governor, STEPS } from '../src/render/governor';

const run = (g: Governor, frameMs: number, seconds: number, active = true) => {
  const changes = [];
  for (let t = 0; t < seconds * 1000; t += frameMs) {
    const c = g.frame(frameMs, active);
    if (c) changes.push(c);
  }
  return changes;
};

describe('the graphics governor', () => {
  it('leaves a smooth game alone', () => {
    const g = new Governor('auto');
    expect(run(g, 16, 20)).toEqual([]);
    expect(g.current).toEqual(STEPS[0]);
  });
  it('steps down a slow game: resolution first, then Low, then resolution again, and stops at the bottom', () => {
    const g = new Governor('auto');
    const changes = run(g, 60, 60);
    expect(changes).toEqual(STEPS.slice(1));
    expect(g.current).toEqual(STEPS[STEPS.length - 1]);
  });
  it('keeps a chosen setting (only the resolution goes down)', () => {
    const high = new Governor('high');
    expect(run(high, 60, 60)).toEqual([{ quality: 'high', scale: 0.8 }]);
    const low = new Governor('low');
    expect(low.current.quality).toBe('low');
    expect(run(low, 60, 60).every((s) => s.quality === 'low')).toBe(true);
  });
  it("menus and pauses don't count", () => {
    const g = new Governor('auto');
    expect(run(g, 60, 30, false)).toEqual([]);
    expect(g.frame(5000, true)).toBeNull();
  });
});
