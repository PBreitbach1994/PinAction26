import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics, testDrive, type Rapier } from '../src';
import { TWEENER } from './helpers';

let R: Rapier;
beforeAll(async () => {
  R = await initPhysics();
});

describe('ball test drive', () => {
  it('each ball on its own line to the pocket: a strong solid is played farther out than a pearl; plastic goes in nearly straight', () => {
    const [solid, pearl, plastic] = testDrive(R, {
      patternId: 'house-40',
      throw: TWEENER,
      balls: [{ ballId: 'storm-ion-max' }, { ballId: 'storm-ion-pro-pearl' }, { ballId: 'house-plastic' }],
    });
    expect(solid.reachesPocket).toBe(true);
    expect(pearl.reachesPocket).toBe(true);
    for (const r of [solid, pearl]) expect(Math.abs(r.analysis.boardAtPins - 17.5)).toBeLessThan(0.5);
    // A stronger ball has to be played farther out (lower target) and sees more of the lane.
    expect(solid.targetBoard).toBeLessThan(pearl.targetBoard);
    expect(solid.path.length).toBeGreaterThan(50);
    expect(solid.path.length).toBeLessThan(300);
    // Plastic gets there almost straight: hardly any angle into the pocket, and no flare.
    expect(plastic.analysis.entryAngleDeg).toBeLessThan(2);
    expect(solid.analysis.entryAngleDeg).toBeGreaterThan(plastic.analysis.entryAngleDeg + 2);
    expect(plastic.analysis.flareIn).toBeLessThan(1);
  });
});
