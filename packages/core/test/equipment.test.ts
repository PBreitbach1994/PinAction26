import { describe, expect, it } from 'vitest';
import {
  CATALOGUE,
  describeTopography,
  DEFAULT_LAYOUT,
  FLAT,
  getBall,
  LANE_SURFACES,
  principalInertia,
  topographyForLane,
  type ThrowParams,
} from '../src/index';
import { makeSim, TWEENER } from './helpers';

const at = async (t: Partial<ThrowParams>, topo = FLAT, surface = LANE_SURFACES.synthetic) => {
  const sim = await makeSim();
  sim.setTopography(topo);
  sim.setLaneSurface(surface);
  return sim.simulateToPins({ ...TWEENER, targetBoard: 10, ...t });
};

describe('drilling layout (rigid-body core)', () => {
  it('the benchmark layout is the default', async () => {
    expect(await at({ equipment: { layout: DEFAULT_LAYOUT } })).toEqual(await at({}));
  });

  it('track flare comes out of the core: most with the pin 3-4.5 in from the PAP, little at 1 in or 6.5 in', async () => {
    const flare = async (pin: number) => (await at({ equipment: { layout: { pinToPapIn: pin, drillAngleDeg: 50 } } })).flareIn;
    const peak = Math.max(await flare(3.375), await flare(4.5));
    expect(await flare(1)).toBeLessThan(peak * 0.5);
    expect(await flare(6.5)).toBeLessThan(peak * 0.3);
    // Real high-flare reactive balls show several inches of flare.
    expect(peak).toBeGreaterThan(4);
    expect(peak).toBeLessThan(9);
  });

  it('more flare means more hook (fresh, drier cover keeps meeting the lane)', async () => {
    const strong = await at({ equipment: { layout: { pinToPapIn: 4, drillAngleDeg: 45 } } });
    const control = await at({ equipment: { layout: { pinToPapIn: 6.5, drillAngleDeg: 45 } } });
    expect(strong.boardAtPins).toBeGreaterThan(control.boardAtPins + 2);
  });

  it('plastic and urethane barely flare; a strong reactive flares several inches', async () => {
    expect((await at({ ballId: 'storm-ice-storm' })).flareIn).toBeLessThan(1.5);
    expect((await at({ ballId: 'hammer-purple-pearl-urethane' })).flareIn).toBeLessThan(3);
    expect((await at({ ballId: 'storm-ion-max' })).flareIn).toBeGreaterThan(4);
  });

  // A finding of the model, not an assumption: turning the pin around the PAP
  // (drill angle) only changes the phase of a fast spin for a symmetric core,
  // so it moves the ball by well under a board. Measured shots can test this
  // (scripts/calibrate.ts).
  it('drill angle has only a small effect on a symmetric core', async () => {
    const low = await at({ equipment: { layout: { pinToPapIn: 4.5, drillAngleDeg: 10 } } });
    const high = await at({ equipment: { layout: { pinToPapIn: 4.5, drillAngleDeg: 90 } } });
    expect(Math.abs(high.boardAtPins - low.boardAtPins)).toBeLessThan(1);
  });
});

describe('ball surface', () => {
  it('a sanded ball reads the lane earlier and hooks more on a house shot than a polished one', async () => {
    const sanded = await at({ equipment: { grit: 500 } });
    const polished = await at({ equipment: { grit: 4000 } });
    expect(sanded.rollFt!).toBeLessThan(polished.rollFt ?? 60);
    expect(sanded.boardAtPins).toBeGreaterThan(polished.boardAtPins + 3);
  });

  it('surface matters more than the core, as the USBC ball motion study found', async () => {
    const surface = (await at({ equipment: { grit: 500 } })).boardAtPins - (await at({ equipment: { grit: 4000 } })).boardAtPins;
    const core = (await at({})).boardAtPins - (await at({ equipment: { layout: { pinToPapIn: 1, drillAngleDeg: 50 } } })).boardAtPins;
    expect(surface).toBeGreaterThan(core);
  });
});

describe('lane surface', () => {
  it('wood (more friction, soaks oil) hooks more than synthetic', async () => {
    const synthetic = await at({}, FLAT, LANE_SURFACES.synthetic);
    const wood = await at({}, FLAT, LANE_SURFACES.wood);
    expect(wood.boardAtPins).toBeGreaterThan(synthetic.boardAtPins + 1);
  });
});

describe('core inertia', () => {
  it('builds the three principal moments from RG, differential and mass bias', () => {
    const m = 6.8;
    const [lo, mid, hi] = principalInertia(getBall('storm-ion-max'), m);
    expect(lo).toBeLessThan(mid);
    expect(mid).toBeLessThan(hi);
    expect(Math.sqrt(lo / m) / 0.0254).toBeCloseTo(2.47, 6);
    expect(Math.sqrt(hi / m) / 0.0254).toBeCloseTo(2.47 + 0.055, 6);
    // Symmetric cores have equal intermediate and high moments.
    const symmetric = CATALOGUE.find((b) => b.coreType === 'symmetric' && b.coverstock.endsWith('reactive'))!;
    const [, smid, shi] = principalInertia(symmetric, m);
    expect(smid).toBe(shi);
  });
});

describe('bowler', () => {
  it('more revs, less speed, less tilt and more rotation each mean more hook', async () => {
    const base = (await at({})).boardAtPins;
    expect((await at({ revRpm: 450 })).boardAtPins).toBeGreaterThan(base);
    expect((await at({ speedMph: 15.5 })).boardAtPins).toBeGreaterThan(base);
    expect((await at({ axisTiltDeg: 30 })).boardAtPins).toBeLessThan(base);
    expect((await at({ axisRotationDeg: 70 })).boardAtPins).toBeGreaterThan(base);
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
