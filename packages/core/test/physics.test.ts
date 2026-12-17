import { describe, expect, it } from 'vitest';
import {
  BALL_RADIUS,
  createOilGrid,
  findPocketLine,
  getOilPattern,
  HEADPIN_Z,
  LaneSim,
  oilAt,
  applyBreakdown,
  cloneOilGrid,
  boardToX,
  FT,
} from '../src/index';
import { makeSim, STRAIGHT_PLASTIC, TWEENER } from './helpers';

describe('ball motion', () => {
  it('the path to the pins is the same with or without pins racked', async () => {
    const sim = await makeSim();
    const bare = sim.simulateToPins(TWEENER);
    sim.setPins(LaneSim.fullRack());
    const racked = sim.simulateShot(TWEENER).analysis;
    expect(racked.boardAtPins).toBeCloseTo(bare.boardAtPins, 6);
    expect(racked.impactSpeedMph).toBeCloseTo(bare.impactSpeedMph, 6);
    expect(racked.entryAngleDeg).toBeCloseTo(bare.entryAngleDeg, 6);
  });

  it('the ball stays on the lane surface all the way to the pins (regression: hop at the pin deck seam)', async () => {
    const sim = await makeSim();
    sim.setPins([]);
    sim.throwBall(TWEENER);
    let maxY = 0;
    while (sim.ballPose()!.position.z > HEADPIN_Z - 0.2) {
      sim.step();
      if (sim.time > 0.1) maxY = Math.max(maxY, sim.ballPose()!.position.y);
    }
    expect(maxY).toBeLessThan(BALL_RADIUS + 0.001);
  });

  it('is deterministic: the same throw gives exactly the same result', async () => {
    const a = await makeSim();
    const b = await makeSim();
    a.setPins(LaneSim.fullRack());
    b.setPins(LaneSim.fullRack());
    const ra = a.simulateShot(TWEENER);
    const rb = b.simulateShot(TWEENER);
    expect(ra.standing).toEqual(rb.standing);
    expect(ra.placements).toEqual(rb.placements);
    expect(ra.analysis).toEqual(rb.analysis);
  });

  it('loses a realistic amount of speed (roughly 10-20%) on the way to the pins', async () => {
    const sim = await makeSim();
    const a = sim.simulateToPins(TWEENER);
    const ratio = a.impactSpeedMph / a.launchSpeedMph;
    expect(ratio).toBeGreaterThan(0.78);
    expect(ratio).toBeLessThan(0.92);
  });

  it('a low-rev plastic ball goes nearly straight', async () => {
    const sim = await makeSim();
    const a = sim.simulateToPins(STRAIGHT_PLASTIC);
    expect(Math.abs(a.boardAtPins - 20)).toBeLessThan(2);
  });

  it('a right-hander hooks left and a left-hander is the exact mirror image', async () => {
    const sim = await makeSim();
    const r = sim.simulateToPins(TWEENER);
    const l = sim.simulateToPins({ ...TWEENER, hand: 'left' });
    // Straight-line board at the pins from laydown 14 through 9 at 15 ft would be ~ -6 (off the lane).
    expect(r.boardAtPins).toBeGreaterThan(r.breakpointBoard + 5);
    // Within 0.02 board: the ball's surface-oil patches are evenly spread but not
    // mirror-symmetric, so a lefty's ball touches slightly different patches.
    expect(Math.abs(l.boardAtPins - r.boardAtPins)).toBeLessThan(0.02);
    expect(Math.abs(l.entryAngleDeg - r.entryAngleDeg)).toBeLessThan(0.02);
  });
});

describe('what changes the hook', () => {
  const hookOf = async (pattern: string, over = {}) => (await makeSim(pattern)).simulateToPins({ ...TWEENER, ...over }).boardAtPins;

  it('more oil means less hook; a dry lane means more', async () => {
    const house = await hookOf('house-40');
    expect(await hookOf('long-45')).toBeLessThan(house);
    expect(await hookOf('dry', { targetBoard: 11 })).toBeGreaterThan(await hookOf('house-40', { targetBoard: 11 }));
  });

  it('more revs hook more; more speed hooks less; more axis tilt hooks less', async () => {
    const base = await hookOf('house-40');
    expect(await hookOf('house-40', { revRpm: 450 })).toBeGreaterThan(base);
    expect(await hookOf('house-40', { speedMph: 20 })).toBeLessThan(base);
    expect(await hookOf('house-40', { axisTiltDeg: 30 })).toBeLessThan(base);
  });

  it('coverstock matters: reactive hooks more than urethane, which hooks more than plastic', async () => {
    const t = { targetBoard: 11 };
    const reactive = await hookOf('house-40', { ...t, ballId: 'hybrid-benchmark' });
    const urethane = await hookOf('house-40', { ...t, ballId: 'urethane-classic' });
    const plastic = await hookOf('house-40', { ...t, ballId: 'house-plastic' });
    expect(reactive).toBeGreaterThan(urethane);
    expect(urethane).toBeGreaterThan(plastic);
  });
});

describe('lines and pin carry', () => {
  it('a tweener has a realistic pocket line on a house shot', async () => {
    const sim = await makeSim();
    const line = findPocketLine(sim, TWEENER);
    expect(line).not.toBeNull();
    const a = line!.analysis;
    expect(a.breakpointFt).toBeGreaterThan(30);
    expect(a.breakpointFt).toBeLessThan(46);
    // USBC: "a league bowler in the 180-200 average range may achieve about a
    // 3-4 degrees entry angle. Elite professionals would be at 5-7 degrees."
    // (2020 String Pinsetter Research Report)
    expect(a.entryAngleDeg).toBeGreaterThan(3);
    expect(a.entryAngleDeg).toBeLessThan(7);
  });

  it("USBC's ramp throw: 17 mph and 250 rpm at release reaches the pins at ~14 mph, rolling at ~550 rpm", async () => {
    // USBC 2020 String Pinsetter Research Report: "approximately 17 mph and
    // 250 rpm... the ball slows to about 14 mph at the pins... rotation rate
    // to pick up to about 550 rpm at the pins."
    for (const axisRotationDeg of [0, 30]) {
      const sim = await makeSim();
      const a = sim.simulateToPins({
        ...TWEENER,
        laydownBoard: 20,
        targetBoard: 20,
        speedMph: 17,
        revRpm: 250,
        axisRotationDeg,
        axisTiltDeg: 10,
      });
      expect(a.impactSpeedMph).toBeGreaterThan(13.3);
      expect(a.impactSpeedMph).toBeLessThan(14.7);
      // In a full roll before the pins, so its spin matches its speed: v / (2 pi r) per second.
      expect(a.rollFt).not.toBeNull();
      expect(a.rollFt!).toBeLessThan(60);
      const rpm = ((a.impactSpeedMph * 0.44704) / (2 * Math.PI * 4.25 * 0.0254)) * 60;
      expect(rpm).toBeGreaterThan(520);
      expect(rpm).toBeLessThan(580);
      sim.dispose();
    }
  });

  it('pocket hits at a good angle strike most of the time', async () => {
    const sim = await makeSim();
    let strikes = 0;
    const boards = [16.5, 17, 17.5, 18, 18.5];
    for (const board of boards) if (sim.simulatePinHit({ board, entryAngleDeg: 6, speedMph: 15 }).standing.length === 0) strikes++;
    expect(strikes).toBeGreaterThanOrEqual(3);
  });

  it('a better entry angle carries better than a straight-on pocket hit', async () => {
    // Pin collisions are chaotic, and a reused simulation's history changes
    // the engine's internal ordering, so each hit gets a fresh simulation.
    const { initPhysics, createOilGrid, getOilPattern } = await import('../src/index');
    const R = await initPhysics();
    const grid = createOilGrid(getOilPattern('house-40'));
    const rate = (angle: number) => {
      let s = 0;
      for (let b = 15.5; b <= 19.51; b += 0.25)
        if (new LaneSim(R, grid).simulatePinHit({ board: b, entryAngleDeg: angle, speedMph: 15 }).standing.length === 0) s++;
      return s;
    };
    // Measured: 0 degrees 6/17, 6 degrees 12/17.
    expect(rate(6)).toBeGreaterThanOrEqual(rate(0) + 3);
  });

  it('a head-on nose hit leaves pins, and so does a light hit', async () => {
    const sim = await makeSim();
    expect(sim.simulatePinHit({ board: 20, entryAngleDeg: 0, speedMph: 15 }).standing.length).toBeGreaterThan(0);
    expect(sim.simulatePinHit({ board: 13, entryAngleDeg: 4, speedMph: 15 }).standing.length).toBeGreaterThan(0);
  });
});

describe('gutters and bumpers', () => {
  const gutterThrow = { ...STRAIGHT_PLASTIC, laydownBoard: 3, targetBoard: 1 };

  it('a ball that leaves the lane is a gutter ball and knocks nothing down', async () => {
    const sim = await makeSim();
    sim.setPins(LaneSim.fullRack());
    const r = sim.simulateShot(gutterThrow);
    expect(r.analysis.gutter).toBe(true);
    expect(r.standing).toHaveLength(10);
  });

  it('bumpers keep the same ball on the lane', async () => {
    const sim = await makeSim();
    sim.setBumpers(true);
    sim.setPins(LaneSim.fullRack());
    const r = sim.simulateShot(gutterThrow);
    expect(r.analysis.gutter).toBe(false);
  });

  it('a ball deflecting off the pins is not a gutter ball', async () => {
    const sim = await makeSim();
    for (let b = 18; b <= 23; b += 0.5)
      expect(sim.simulatePinHit({ board: b, entryAngleDeg: 2, speedMph: 15 }).analysis.gutter).toBe(false);
  });
});

describe('oil', () => {
  it('a house shot has more oil in the middle than outside, and none past its length', () => {
    const g = createOilGrid(getOilPattern('house-40'));
    expect(oilAt(g, boardToX(20), -20 * FT)).toBeGreaterThan(oilAt(g, boardToX(4), -20 * FT) * 2);
    expect(oilAt(g, boardToX(20), -45 * FT)).toBe(0);
  });

  it('breakdown removes oil where the ball rolled and nowhere else', () => {
    const g = createOilGrid(getOilPattern('house-40'));
    const before = cloneOilGrid(g);
    const path = Array.from({ length: 60 }, (_, i) => ({ x: boardToX(10), y: 0, z: -(i + 0.5) * FT * 0.5 }));
    applyBreakdown(g, path);
    expect(oilAt(g, boardToX(10), -10 * FT)).toBeLessThan(oilAt(before, boardToX(10), -10 * FT));
    expect(oilAt(g, boardToX(30), -10 * FT)).toBe(oilAt(before, boardToX(30), -10 * FT));
  });

  it('carry-down follows the ball, puts back only part of what it picks up, and never stripes boards it missed', async () => {
    const { BOARDS, FEET } = await import('../src/index');
    const g = createOilGrid(getOilPattern('house-40'));
    const before = cloneOilGrid(g);
    // A hooking track: board 10 down to 40 ft, then across to board 17 by the pins.
    const path = Array.from({ length: FEET }, (_, f) => {
      const board = f < 40 ? 10 : 10 + ((f - 40) / (FEET - 40)) * 7;
      return { x: boardToX(board), z: -(f + 0.5) * FT };
    });
    applyBreakdown(g, path);
    const sum = (rows: Float32Array[]) => rows.reduce((s, r) => s + r.reduce((a, b) => a + b, 0), 0);
    const removed = sum(before.units) - sum(g.units);
    // The cover soaks up most of what it picks up, so the lane loses oil overall.
    expect(removed).toBeGreaterThan(0);
    // Past the pattern, oil appears only on boards the ball crossed (+/- its 3-board ring).
    for (let f = 41; f < FEET; f++) {
      const ballBoard = Math.round(10 + ((f - 40) / (FEET - 40)) * 7);
      for (let b = 1; b <= BOARDS; b++) {
        const gained = g.units[f][b - 1] - before.units[f][b - 1];
        if (Math.abs(b - ballBoard) > 1) expect(gained, `foot ${f} board ${b}`).toBeCloseTo(0, 9);
      }
    }
    // The back end gains far less than the track lost (regression: ~90% of it used to be dumped there).
    const backGain = sum(g.units.slice(40)) - sum(before.units.slice(40));
    const frontLoss = sum(before.units.slice(0, 40)) - sum(g.units.slice(0, 40));
    expect(backGain).toBeGreaterThan(0);
    expect(backGain).toBeLessThan(0.25 * frontLoss);
  });
});

describe('bowler styles', () => {
  it("every style's default line on a fresh house shot gets near the pocket at 60% power", async () => {
    const { BOWLER_STYLES, powerToSpeed } = await import('../src/index');
    const sim = await makeSim();
    for (const s of BOWLER_STYLES) {
      const a = sim.simulateToPins({
        hand: 'right',
        ballId: s.id === 'straight' ? 'house-plastic' : 'hybrid-benchmark',
        ...s.defaultAim,
        speedMph: powerToSpeed(0.6, s.speedRange),
        revRpm: s.revRate,
        axisTiltDeg: s.axisTilt,
        launchErrorDeg: 0,
      });
      expect(a.gutter, s.id).toBe(false);
      expect(Math.abs(a.boardAtPins - 17.5), s.id).toBeLessThan(2.5);
    }
  });
});

describe('containment', () => {
  it('the ball never leaves the lane, pit or kickbacks (regression: it sank through the deck or hopped a kickback)', async () => {
    const { BOWLER_STYLES, powerToSpeed, PIT_DEPTH, HALF_WIDTH, GUTTER_WIDTH } = await import('../src/index');
    const sim = await makeSim();
    const wall = HALF_WIDTH + GUTTER_WIDTH + 0.05;
    let shots = 0;
    for (const style of BOWLER_STYLES)
      for (const power of [0, 1])
        for (const target of [5, 14, 20, 26, 35])
          for (const err of [-1.3, 1.3]) {
            if (++shots % 3) continue; // a spread of 60 shots
            sim.setPins(LaneSim.fullRack());
            sim.throwBall({
              hand: 'right',
              ballId: 'hybrid-benchmark',
              ...style.defaultAim,
              targetBoard: target,
              speedMph: powerToSpeed(power, style.speedRange),
              revRpm: style.revRate,
              axisTiltDeg: style.axisTilt,
              launchErrorDeg: err,
            });
            while (!sim.isSettled()) {
              sim.step();
              const p = sim.ballPose()!.position;
              expect(p.y, `${style.id} ${power} ${target} ${err}`).toBeGreaterThan(-PIT_DEPTH - 0.01);
              expect(Math.abs(p.x), `${style.id} ${power} ${target} ${err}`).toBeLessThan(wall);
            }
            expect(sim.time).toBeLessThan(10);
          }
  }, 120_000);
});

describe('named oil patterns', () => {
  it('every pattern has a pocket line for a tweener from somewhere on the lane', async () => {
    const { OIL_PATTERNS, NAMED_PATTERNS } = await import('../src/index');
    expect(NAMED_PATTERNS.length).toBeGreaterThanOrEqual(10);
    for (const p of OIL_PATTERNS.filter((x) => x.id !== 'dry')) {
      const sim = await makeSim(p.id);
      let found = false;
      for (const laydown of [12, 16, 20, 24, 28]) {
        if (findPocketLine(sim, { ...TWEENER, laydownBoard: laydown })) {
          found = true;
          break;
        }
      }
      expect(found, p.name).toBe(true);
    }
  }, 120_000);

  it('the short PBA Cheetah plays further outside than the long Shark', async () => {
    const cheetah = findPocketLine(await makeSim('pba-cheetah'), TWEENER)!;
    const shark = findPocketLine(await makeSim('pba-shark'), TWEENER)!;
    expect(cheetah.analysis.breakpointBoard).toBeLessThan(shark.analysis.breakpointBoard);
  });
});
