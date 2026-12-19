import { describe, expect, it } from 'vitest';
import { findPocketLine, PIN_SPOTS, pinBoard, sparePlan, type ThrowParams } from '../src';
import { makeSim } from './helpers';

describe('spare coach: the plan', () => {
  it('a single pin: hit it square, standing across the lane', () => {
    const p = sparePlan([10], 'right')!;
    expect(p).toMatchObject({ keyPin: 10, split: false, target: [10] });
    expect(p.board).toBeCloseTo(pinBoard(10, 'right'), 0);
    expect(p.laydown).toBeGreaterThan(30); // 10 pin is on the right: stand left
    expect(sparePlan([7], 'right')!.laydown).toBeLessThan(10);
    expect(p.advice).toMatch(/hit the 10 square/i);
  });

  it('3-6-10: hit the 3 on its left side, so the ball drives into the 6 and 10', () => {
    const p = sparePlan([3, 6, 10], 'right')!;
    expect(p.keyPin).toBe(3);
    expect(p.board).toBeGreaterThan(pinBoard(3, 'right'));
    expect(p.advice).toMatch(/3 pin on its left side to carry the 6-10/);
    // A left-hander sees it mirrored.
    expect(sparePlan([2, 4, 7], 'left')!.advice).toMatch(/2 pin on its right side/);
  });

  it('splits: the bigger side, or between equals the hand side', () => {
    expect(sparePlan([7, 10], 'right')).toMatchObject({ split: true, target: [10] });
    expect(sparePlan([7, 10], 'left')).toMatchObject({ split: true, target: [7] });
    expect(sparePlan([4, 7, 10], 'right')).toMatchObject({ split: true, target: [4, 7], keyPin: 4 });
    expect(sparePlan([], 'right')).toBeNull();
  });
});

describe('spare coach: following it with a plastic spare ball converts the common spares', () => {
  const base: ThrowParams = {
    hand: 'right',
    ballId: 'house-plastic',
    laydownBoard: 20,
    targetBoard: 20,
    speedMph: 18,
    revRpm: 300,
    axisRotationDeg: 40,
    axisTiltDeg: 18,
    launchErrorDeg: 0,
  };
  for (const leave of [[10], [7], [3, 6, 10], [2, 4, 5, 8], [6], [5]]) {
    it(`the ${leave.join('-')}`, async () => {
      const plan = sparePlan(leave, 'right')!;
      const probe = await makeSim();
      const line = findPocketLine(probe, { ...base, laydownBoard: plan.laydown }, plan.board);
      probe.dispose();
      expect(line, 'a line exists').not.toBeNull();
      const sim = await makeSim();
      sim.setPins(leave.map((num) => ({ num, x: PIN_SPOTS[num - 1].x, z: PIN_SPOTS[num - 1].z })));
      const r = sim.simulateShot({ ...base, laydownBoard: plan.laydown, targetBoard: line!.targetBoard });
      sim.dispose();
      expect(r.standing, `leave ${leave.join('-')}`).toEqual([]);
    });
  }
});
