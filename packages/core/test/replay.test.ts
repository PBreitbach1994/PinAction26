import { beforeAll, describe, expect, it } from 'vitest';
import {
  BOWLER_STYLES,
  careerBowler,
  STARTING_ATTRIBUTES,
  implausibleThrow,
  invalidRelease,
  releaseFromShots,
  releaseVariation,
  physicalGame,
  initPhysics,
  LaneSim,
  laneConditions,
  Match,
  powerToSpeed,
  releaseQuality,
  replayNextBall,
  toShotRecord,
  type PlayerSetup,
  type Rapier,
  type ShotRecord,
  type ThrowParams,
} from '../src';
import { seededRandom } from '../src/random';
import { TWEENER } from './helpers';

let R: Rapier;
beforeAll(async () => {
  R = await initPhysics();
});

/** Plays a whole match the way the game does: one LaneSim reused for every ball. */
function playLikeTheDevice(setups: PlayerSetup[], lane: number, seed: number, pair = false) {
  const match = new Match(setups, 'house-40', { pair });
  const sim = new LaneSim(R, match.oil);
  const rand = seededRandom(seed);
  const balls: { throw: ThrowParams; record: ShotRecord }[] = [];
  while (!match.isOver) {
    const p = match.currentPlayer.setup;
    // The lane this ball is on (with a pair, it alternates).
    const c = laneConditions(lane + match.laneIndex());
    sim.setTopography(c.topography);
    sim.setLaneSurface(c.surface);
    sim.setOil(match.oil);
    sim.setBumpers(p.bumpers);
    sim.setPins(match.placementsForNextBall());
    const t: ThrowParams = {
      ...TWEENER,
      hand: p.hand,
      ballId: p.ballId,
      targetBoard: 7 + rand() * 6,
      speedMph: 16 + rand() * 3,
      launchErrorDeg: (rand() - 0.5) * 1.5,
    };
    sim.throwBall(t);
    while (!sim.isSettled()) sim.step();
    const outcome = match.recordShot(sim.result());
    expect(outcome).toBeTruthy();
    balls.push({ throw: t, record: toShotRecord(sim.result()) });
  }
  sim.dispose();
  return { match, balls };
}

describe('server replay', () => {
  it('a ball gives the same pins whatever was simulated before it', () => {
    const fresh = new LaneSim(
      R,
      new Match([{ name: 'A', styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers: false }], 'house-40').oil,
    );
    fresh.setPins(LaneSim.fullRack());
    const a = toShotRecord(fresh.simulateShot(TWEENER));

    const busy = new LaneSim(
      R,
      new Match([{ name: 'A', styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers: false }], 'house-40').oil,
    );
    for (const target of [5, 9, 12]) {
      busy.setPins(LaneSim.fullRack());
      busy.simulateShot({ ...TWEENER, targetBoard: target });
    }
    busy.setPins(LaneSim.fullRack());
    const b = toShotRecord(busy.simulateShot(TWEENER));
    expect(b).toEqual(a);
    fresh.dispose();
    busy.dispose();
  });

  it('replaying every ball of a game from the saved records gives exactly what the device got', { timeout: 120_000 }, () => {
    const setups: PlayerSetup[] = [
      { name: 'Righty', styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers: false },
      { name: 'Lefty', styleId: 'stroker', hand: 'left', ballId: 'storm-ion-max', bumpers: true },
    ];
    // Lane 15: wood, with its own tilt and crown.
    const { balls } = playLikeTheDevice(setups, 15, 7);
    const records: ShotRecord[] = [];
    let marks = 0;
    for (const b of balls) {
      const match = Match.restore(setups, 'house-40', records);
      const replayed = replayNextBall(R, match, 15, JSON.parse(JSON.stringify(b.throw)));
      expect(replayed).toEqual(b.record);
      if (b.record.standing.length < 10) marks++;
      records.push(b.record);
    }
    // Sanity: a real game was bowled (pins fell, both players finished).
    expect(balls.length).toBeGreaterThanOrEqual(24);
    expect(marks).toBeGreaterThan(10);
  });
});

describe('lane pairs', () => {
  it(
    'replaying a game on a lane pair (15 and 16: different tilt and crown) gives exactly what the device got',
    { timeout: 120_000 },
    () => {
      const setups: PlayerSetup[] = [
        { name: 'A', styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers: false },
        { name: 'B', styleId: 'cranker', hand: 'right', ballId: 'storm-ion-max', bumpers: false },
      ];
      const { balls } = playLikeTheDevice(setups, 15, 11, true);
      const records: ShotRecord[] = [];
      for (const b of balls) {
        const match = Match.restore(setups, 'house-40', records, { pair: true });
        expect(replayNextBall(R, match, 15, b.throw)).toEqual(b.record);
        records.push(b.record);
      }
    },
  );
});

describe('frame rate does not change the result', () => {
  it('advancing a few steps per frame ends on the same step as the server (regression: the game checked once per frame and overshot)', () => {
    // A release where the old loop disagreed on slow frames (6 of 90 shots at 60-180 steps a frame).
    const release = { speedMph: 17.2, revRpm: 405, axisRotationDeg: 60, axisTiltDeg: 18 };
    const throws = [5, 8, 8.5, 8.75, 9.25, 11].map((targetBoard) => ({ ...TWEENER, ...release, targetBoard }));
    for (const t of throws) {
      const server = new LaneSim(
        R,
        new Match([{ name: 'A', styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers: false }], 'house-40').oil,
      );
      server.setPins(LaneSim.fullRack());
      const expected = toShotRecord(server.simulateShot(t));
      server.dispose();
      // From a fast device (3 steps a frame) to the game's cap on a very slow one (60), and beyond.
      for (const perFrame of [3, 23, 60, 180]) {
        const device = new LaneSim(
          R,
          new Match([{ name: 'A', styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers: false }], 'house-40').oil,
        );
        device.setPins(LaneSim.fullRack());
        device.throwBall(t);
        while (!device.advance(perFrame));
        expect(toShotRecord(device.result()), `${perFrame} steps a frame`).toEqual(expected);
        device.dispose();
      }
    }
  });
});

describe('plausible throws', () => {
  const player = (styleId: string) => ({ hand: 'right', styleId });

  it('accepts every throw the game itself can make, for every style and attribute extreme', () => {
    for (const style of BOWLER_STYLES) {
      for (const level of [20, 50, 99]) {
        const b = careerBowler({ styleId: style.id, attributes: { accuracy: level, power: level, revs: level, control: level } });
        for (const power of [0, 0.5, 1]) {
          for (const timing of [-1, -0.1, 0, 0.05, 1]) {
            const rel = releaseQuality(timing, b.accuracy);
            const t: ThrowParams = {
              hand: 'right',
              ballId: 'hybrid-benchmark',
              laydownBoard: 20,
              targetBoard: 10,
              speedMph: powerToSpeed(power, b.speedRange),
              revRpm: b.revRate * rel.revFactor,
              axisRotationDeg: style.defaultAim.axisRotationDeg,
              axisTiltDeg: b.axisTilt,
              launchErrorDeg: rel.launchErrorDeg,
            };
            expect(implausibleThrow(t, player(style.id)), `${style.id} ${level} ${power} ${timing}`).toBeNull();
          }
        }
      }
    }
  });

  it('rejects what the game cannot make', () => {
    const ok: ThrowParams = { ...TWEENER };
    expect(implausibleThrow(ok, player('tweener'))).toBeNull();
    expect(implausibleThrow({ ...ok, speedMph: 30 }, player('tweener'))).toMatch(/speed/);
    expect(implausibleThrow({ ...ok, revRpm: 900 }, player('tweener'))).toMatch(/rpm/);
    expect(implausibleThrow({ ...ok, axisTiltDeg: 0 }, player('tweener'))).toMatch(/tilt/);
    expect(implausibleThrow({ ...ok, launchErrorDeg: -5 }, player('tweener'))).toMatch(/release/);
    expect(implausibleThrow({ ...ok, hand: 'left' }, player('tweener'))).toMatch(/hand/);
    expect(implausibleThrow({ ...ok, ballId: 'made-up' }, player('tweener'))).toMatch(/ball/);
    expect(implausibleThrow({ ...ok, speedMph: NaN }, player('tweener'))).toMatch(/invalid/);
    expect(implausibleThrow({ ...ok, laydownBoard: 60 }, player('tweener'))).toMatch(/off the lane/);
    // Rotation is the bowler's, not chosen per shot.
    expect(implausibleThrow({ ...ok, axisRotationDeg: 80 }, player('tweener'))).toMatch(/rotation/);
  });

  it("a bowler's measured release (e.g. from a Storm Sensor) sets their speed band, revs, tilt and rotation", () => {
    // Numbers from a real sensor session: 17.2 mph, 405 rpm, 18° tilt, 60° rotation.
    const release = { speedMph: 17.2, revRpm: 405, axisTiltDeg: 18, axisRotationDeg: 60 };
    const me = { hand: 'right', styleId: 'tweener', release };
    const g = physicalGame(me);
    // Their usual speed is a normal (70%) shot.
    expect(powerToSpeed(0.7, g.speedRange)).toBeCloseTo(17.2, 9);
    const t = (power: number, timing: number): ThrowParams => {
      const rel = releaseQuality(timing, 1);
      return {
        ...TWEENER,
        speedMph: powerToSpeed(power, g.speedRange),
        revRpm: g.revRate * rel.revFactor,
        axisTiltDeg: g.axisTilt,
        axisRotationDeg: g.axisRotationDeg,
        launchErrorDeg: rel.launchErrorDeg,
      };
    };
    for (const p of [0, 0.7, 1]) for (const timing of [-1, 0, 1]) expect(implausibleThrow(t(p, timing), me)).toBeNull();
    // Someone else's numbers are refused.
    expect(implausibleThrow({ ...t(0.7, 0), revRpm: 500 }, me)).toMatch(/rpm/);
    expect(implausibleThrow({ ...t(0.7, 0), axisTiltDeg: 14 }, me)).toMatch(/tilt/);
    expect(implausibleThrow({ ...t(0.7, 0), axisRotationDeg: 45 }, me)).toMatch(/rotation/);
    expect(invalidRelease(release)).toBeNull();
    expect(invalidRelease({ ...release, revRpm: 1200 })).toMatch(/revRpm/);
  });
});

describe('career with your own release', () => {
  const release = { speedMph: 17.2, revRpm: 405, axisTiltDeg: 18, axisRotationDeg: 60 };
  it('starts from exactly your numbers, then Power and Revs grow from them', () => {
    const start = careerBowler({ styleId: 'tweener', attributes: { ...STARTING_ATTRIBUTES }, release });
    expect(start.revRate).toBe(405);
    expect(start.axisTilt).toBe(18);
    expect(start.defaultAim.axisRotationDeg).toBe(60);
    expect(powerToSpeed(0.7, start.speedRange)).toBeCloseTo(17.2, 9);
    const pro = careerBowler({ styleId: 'tweener', attributes: { accuracy: 99, power: 99, revs: 99, control: 99 }, release });
    expect(pro.revRate).toBeGreaterThan(405);
    expect(pro.speedRange[1]).toBeGreaterThan(start.speedRange[1]);
    expect(pro.axisTilt).toBe(18);
  });

  it('the server accepts every throw a career bowler with a release can make, at any level, and nothing else', () => {
    const me = { hand: 'right', styleId: 'tweener', release };
    for (const level of [35, 60, 99]) {
      const b = careerBowler({ styleId: 'tweener', attributes: { accuracy: level, power: level, revs: level, control: level }, release });
      for (const power of [0, 1]) {
        for (const timing of [-1, 0, 1]) {
          const rel = releaseQuality(timing, b.accuracy);
          const t: ThrowParams = {
            ...TWEENER,
            speedMph: powerToSpeed(power, b.speedRange),
            revRpm: b.revRate * rel.revFactor,
            axisTiltDeg: b.axisTilt,
            axisRotationDeg: b.defaultAim.axisRotationDeg,
            launchErrorDeg: rel.launchErrorDeg,
          };
          expect(implausibleThrow(t, me, { career: true }), `level ${level}`).toBeNull();
        }
      }
    }
    // Outside a career, the same release can't grow.
    const pro = careerBowler({ styleId: 'tweener', attributes: { accuracy: 99, power: 99, revs: 99, control: 99 }, release });
    expect(implausibleThrow({ ...TWEENER, speedMph: 17.2, revRpm: pro.revRate, axisTiltDeg: 18, axisRotationDeg: 60 }, me)).toMatch(/rpm/);
  });
});

describe('your real consistency', () => {
  // Two real sensor shots.
  const shots = [
    { speedMph: 17.2, revRpm: 405, axisTiltDeg: 18, axisRotationDeg: 60 },
    { speedMph: 16.9, revRpm: 419, axisTiltDeg: 17, axisRotationDeg: 38 },
  ];

  it('a release from several shots is their average and spread', () => {
    const r = releaseFromShots(shots);
    expect(r).toMatchObject({ speedMph: 17.05, revRpm: 412, axisRotationDeg: 49 });
    expect(r.spread!.revRpm).toBeCloseTo(9.9, 1);
    expect(r.spread!.axisRotationDeg).toBeCloseTo(15.6, 1);
    expect(invalidRelease(r)).toBeNull();
    expect(releaseFromShots([shots[0]]).spread).toBeUndefined();
    expect(invalidRelease({ ...r, spread: { ...r.spread!, revRpm: 500 } })).toMatch(/spread/);
  });

  it('every varied throw passes the server, and throws beyond the spread do not', () => {
    const release = releaseFromShots(shots);
    const me = { hand: 'right', styleId: 'tweener', release };
    const g = physicalGame(me);
    const rand = seededRandom(42);
    for (let i = 0; i < 3000; i++) {
      const v = releaseVariation(release.spread!, rand);
      const rel = releaseQuality((rand() - 0.5) * 2, 1);
      const t: ThrowParams = {
        ...TWEENER,
        speedMph: powerToSpeed(rand(), g.speedRange) + v.speedMph,
        revRpm: (g.revRate + v.revRpm) * rel.revFactor,
        axisTiltDeg: g.axisTilt + v.axisTiltDeg,
        axisRotationDeg: g.axisRotationDeg + v.axisRotationDeg,
        launchErrorDeg: rel.launchErrorDeg,
      };
      expect(implausibleThrow(t, me), `throw ${i}`).toBeNull();
      for (const k of ['speedMph', 'revRpm', 'axisTiltDeg', 'axisRotationDeg'] as const)
        expect(Math.abs(v[k])).toBeLessThanOrEqual(3 * release.spread![k] + 1e-9);
    }
    const wild = { ...TWEENER, speedMph: 17.1, revRpm: 412, axisTiltDeg: 18, axisRotationDeg: 49 + 3 * 15.6 + 1 };
    expect(implausibleThrow(wild, me)).toMatch(/rotation/);
  });
});
