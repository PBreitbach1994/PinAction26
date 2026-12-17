import { describe, expect, it } from 'vitest';
import {
  ballGrip,
  describeTopography,
  DEFAULT_LAYOUT,
  FLAT,
  flareFactor,
  getBall,
  topographyForLane,
  type ThrowParams,
} from '../src/index';
import { makeSim, TWEENER } from './helpers';

const at = async (t: Partial<ThrowParams>, topo = FLAT) => {
  const sim = await makeSim();
  sim.setTopography(topo);
  return sim.simulateToPins({ ...TWEENER, targetBoard: 10, ...t });
};

describe('drilling layout', () => {
  it('the default layout changes nothing', async () => {
    expect(await at({ equipment: { layout: DEFAULT_LAYOUT } })).toEqual(await at({}));
    expect(ballGrip(getBall('hybrid-benchmark'), {})).toEqual(ballGrip(getBall('hybrid-benchmark'), { layout: DEFAULT_LAYOUT }));
  });

  it('flare peaks with the pin about 3 3/8 in from the PAP', () => {
    expect(flareFactor(3.375)).toBeCloseTo(1, 6);
    expect(flareFactor(1)).toBeLessThan(flareFactor(3));
    expect(flareFactor(6)).toBeLessThan(flareFactor(4));
  });

  it('a max-flare layout hooks more than a control layout', async () => {
    const strong = await at({ equipment: { layout: { pinToPapIn: 3.375, drillAngleDeg: 45 } } });
    const control = await at({ equipment: { layout: { pinToPapIn: 6, drillAngleDeg: 45 } } });
    expect(strong.boardAtPins).toBeGreaterThan(control.boardAtPins);
  });

  it('a higher drill angle pushes the breakpoint further down the lane', async () => {
    const low = await at({ equipment: { layout: { pinToPapIn: 4.5, drillAngleDeg: 20 } } });
    const high = await at({ equipment: { layout: { pinToPapIn: 4.5, drillAngleDeg: 80 } } });
    expect(high.breakpointFt).toBeGreaterThan(low.breakpointFt);
  });
});

describe('surface', () => {
  it('a sanded ball reads the lane earlier than a polished one', async () => {
    const sanded = await at({ equipment: { grit: 500 } });
    const polished = await at({ equipment: { grit: 4000 } });
    expect(sanded.breakpointFt).toBeLessThan(polished.breakpointFt);
  });
});

describe('lane topography', () => {
  it('a flat lane changes nothing', async () => {
    const sim = await makeSim();
    expect(sim.simulateToPins(TWEENER)).toEqual((await makeSim()).simulateToPins(TWEENER));
  });

  it('a lane higher on the right pushes the ball left, and the reverse', async () => {
    const flat = await at({});
    const leftward = await at({}, { tiltFrontIn: 0.04, tiltBackIn: 0.04, crownIn: 0 });
    const rightward = await at({}, { tiltFrontIn: -0.04, tiltBackIn: -0.04, crownIn: 0 });
    // Boards count from the right, so further left = higher board.
    expect(leftward.boardAtPins).toBeGreaterThan(flat.boardAtPins);
    expect(rightward.boardAtPins).toBeLessThan(flat.boardAtPins);
    // Small, like the real thing: within a few boards.
    expect(Math.abs(leftward.boardAtPins - flat.boardAtPins)).toBeLessThan(4);
  });

  it('every lane has its own fixed, legal topography', () => {
    expect(topographyForLane(7)).toEqual(topographyForLane(7));
    expect(topographyForLane(7)).not.toEqual(topographyForLane(8));
    for (let lane = 1; lane <= 40; lane++) {
      const t = topographyForLane(lane);
      expect(Math.abs(t.tiltFrontIn)).toBeLessThanOrEqual(0.04);
      expect(Math.abs(t.tiltBackIn)).toBeLessThanOrEqual(0.04);
      expect(describeTopography(t)).toMatch(/^This lane/);
    }
    expect(describeTopography(FLAT)).toBe('This lane is very flat.');
  });
});
