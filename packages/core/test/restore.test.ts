import { describe, expect, it } from 'vitest';
import { LaneSim, Match, toShotRecord, validateShotRecord, frameTotals, type PlayerSetup, type ShotRecord } from '../src/index';
import { makeSim, TWEENER } from './helpers';

const players: PlayerSetup[] = [
  { name: 'A', styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers: false },
  { name: 'B', styleId: 'stroker', hand: 'left', ballId: 'urethane-classic', bumpers: true },
];

describe('restoring a match', () => {
  it('a restored match is identical to the live one (scores, pins and oil)', async () => {
    const sim = await makeSim();
    const live = new Match(players, 'house-40');
    const records: ShotRecord[] = [];
    // Eight real simulated balls with varied aim, so the oil wears unevenly.
    for (let i = 0; i < 8; i++) {
      sim.setOil(live.oil);
      sim.setPins(live.placementsForNextBall());
      const hand = live.currentPlayer.setup.hand;
      const record = toShotRecord(sim.simulateShot({ ...TWEENER, hand, targetBoard: 8 + (i % 3) }));
      records.push(JSON.parse(JSON.stringify(record))); // as if saved and loaded
      live.recordShotRecord(record);
    }
    const restored = Match.restore(players, 'house-40', records);
    expect(restored.current).toBe(live.current);
    expect(restored.players.map((p) => frameTotals(p.game))).toEqual(live.players.map((p) => frameTotals(p.game)));
    expect(restored.players.map((p) => p.game)).toEqual(live.players.map((p) => p.game));
    expect(restored.placementsForNextBall()).toEqual(live.placementsForNextBall());
    expect(restored.oil.units).toEqual(live.oil.units);
  });

  it('keeps the record small', async () => {
    const sim = await makeSim();
    sim.setPins(LaneSim.fullRack());
    const record = toShotRecord(sim.simulateShot(TWEENER));
    expect(record.track.length).toBeLessThanOrEqual(60);
    expect(JSON.stringify(record).length).toBeLessThan(4000);
  });

  it('reports who bowls next', () => {
    const m = new Match(players, 'house-40');
    expect(m.nextBall()).toEqual({ playerIndex: 0, frameIndex: 0 });
    m.recordShotRecord({ standing: [], placements: [], gutter: false, track: [] });
    expect(m.nextBall()).toEqual({ playerIndex: 1, frameIndex: 0 });
  });
});

describe('validating a record', () => {
  const ok: ShotRecord = {
    standing: [7, 10],
    placements: [
      { num: 7, x: -0.45, z: -19 },
      { num: 10, x: 0.45, z: -19 },
    ],
    gutter: false,
    track: [],
  };

  it('accepts a legal ball', () => {
    expect(() => validateShotRecord(ok, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).not.toThrow();
  });

  it('rejects pins that were not standing, repeats, bad numbers and mismatched placements', () => {
    expect(() => validateShotRecord(ok, [7])).toThrow(/not standing/);
    expect(() => validateShotRecord({ ...ok, standing: [7, 7] }, [7, 10])).toThrow(/repeat/);
    expect(() => validateShotRecord({ ...ok, standing: [11], placements: [] }, [1])).toThrow(/invalid pin/);
    expect(() => validateShotRecord({ ...ok, placements: [] }, [7, 10])).toThrow(/placements/);
    expect(() => validateShotRecord({ ...ok, track: [{ x: 99, z: -1 }] }, [7, 10])).toThrow(/range/);
  });

  it('a match refuses balls after it is over', () => {
    const m = new Match([players[0]], 'house-40');
    for (let i = 0; i < 12; i++) m.recordShotRecord({ standing: [], placements: [], gutter: false, track: [] });
    expect(() => m.recordShotRecord({ standing: [], placements: [], gutter: false, track: [] })).toThrow(/over/);
  });
});
