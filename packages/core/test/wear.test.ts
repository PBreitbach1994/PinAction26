import { describe, expect, it } from 'vitest';
import { deoiled, soakAfterGame, wornGrit } from '../src';
import { makeSim, TWEENER } from './helpers';

/** Board at the pins for the same throw (higher = the ball hooked more, for a right-hander). */
async function hook(equipment: { grit?: number; soak?: number }) {
  const sim = await makeSim();
  const a = sim.simulateToPins({ ...TWEENER, ballId: 'storm-ion-max', targetBoard: 8, equipment });
  sim.dispose();
  return a.boardAtPins;
}

describe('ball wear', () => {
  it('a sanded surface wears smoother with games, towards a lane shine; polish does not change', () => {
    expect(wornGrit(500, 0)).toBe(500);
    expect(wornGrit(500, 60)).toBeGreaterThan(2500);
    expect(wornGrit(500, 600)).toBeLessThanOrEqual(4000);
    expect(wornGrit(500, 30)).toBeGreaterThan(wornGrit(500, 10));
    expect(wornGrit(5000, 100)).toBe(5000);
  });

  it('reactive covers soak up oil game by game; plastic does not; de-oiling draws most of it out', () => {
    let soak = 0;
    for (let g = 0; g < 30; g++) soak = soakAfterGame(soak, 'solid-reactive');
    expect(soak).toBeGreaterThan(0.6);
    expect(soak).toBeLessThan(1);
    expect(soakAfterGame(0, 'plastic')).toBe(0);
    expect(soakAfterGame(0, 'urethane')).toBeLessThan(soakAfterGame(0, 'pearl-reactive'));
    expect(deoiled(0.8)).toBeCloseTo(0.12, 3);
  });

  it('a soaked ball and a worn-smooth surface both hook less', async () => {
    const fresh = await hook({ grit: 2000 });
    const soaked = await hook({ grit: 2000, soak: 0.8 });
    const worn = await hook({ grit: wornGrit(2000, 60) });
    expect(fresh - soaked).toBeGreaterThan(1);
    expect(fresh - worn).toBeGreaterThan(0.5);
  });
});
