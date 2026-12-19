import { describe, expect, it } from 'vitest';
import { Match, type PlayerSetup } from '../src/session';
import type { ShotResult } from '../src/sim';
import { totalScore } from '../src/scoring';

const setup = (name: string): PlayerSetup => ({ name, styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers: false });

/** A fake shot result that leaves the given pins standing. */
function shot(standing: number[], opts: { gutter?: boolean } = {}): ShotResult {
  return {
    standing,
    placements: standing.map((num) => ({ num, x: 0, z: -18 })),
    analysis: {
      launchSpeedMph: 17,
      impactSpeedMph: 15,
      revRpm: 350,
      boardAtArrows: 10,
      breakpointBoard: 7,
      breakpointFt: 40,
      rollFt: 50,
      flareIn: 2,
      entryAngleDeg: 5,
      boardAtPins: 17.5,
      gutter: opts.gutter ?? false,
    },
    path: [],
  };
}

describe('match', () => {
  it('alternates players after each completed frame', () => {
    const m = new Match([setup('A'), setup('B')], 'house-40');
    expect(m.currentPlayer.setup.name).toBe('A');
    expect(m.recordShot(shot([])).turnOver).toBe(true); // strike
    expect(m.currentPlayer.setup.name).toBe('B');
    expect(m.recordShot(shot([7])).turnOver).toBe(false);
    expect(m.currentPlayer.setup.name).toBe('B');
    expect(m.pinsForNextBall()).toEqual([7]);
    expect(m.placementsForNextBall().map((p) => p.num)).toEqual([7]);
    m.recordShot(shot([]));
    expect(m.currentPlayer.setup.name).toBe('A');
    expect(m.pinsForNextBall()).toHaveLength(10);
  });

  it('reports strikes, doubles, turkeys and a perfect game', () => {
    const m = new Match([setup('A')], 'house-40');
    const events = Array.from({ length: 12 }, () => m.recordShot(shot([])).events);
    expect(events[0]).toEqual(['strike']);
    expect(events[1]).toEqual(['strike', 'double']);
    expect(events[2]).toEqual(['strike', 'turkey']);
    expect(events[3]).toEqual(['strike', 'hambone']);
    expect(events[4]).toEqual(['strike', 'bagger']);
    expect(events[11]).toEqual(['strike', 'perfect']);
    expect(m.isOver).toBe(true);
    expect(totalScore(m.players[0].game)).toBe(300);
  });

  it('reports splits, converted splits, gutters and misses', () => {
    const m = new Match([setup('A')], 'house-40');
    expect(m.recordShot(shot([7, 10])).events).toEqual(['split']);
    expect(m.recordShot(shot([])).events).toEqual(['spare', 'split-converted']);
    expect(m.recordShot(shot([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], { gutter: true })).events).toEqual(['gutter']);
    expect(m.recordShot(shot([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).events).toEqual(['miss']);
  });

  it('finishes a multi-player match only when everyone is done', () => {
    const m = new Match([setup('A'), setup('B')], 'house-40');
    let last;
    for (let i = 0; i < 24; i++) last = m.recordShot(shot([]));
    expect(last!.matchOver).toBe(true);
    expect(m.players.map((p) => totalScore(p.game))).toEqual([300, 300]);
  });

  it('wears the oil down as balls are thrown', () => {
    const m = new Match([setup('A')], 'house-40');
    const before = m.oil.units[10][9];
    const r = shot([]);
    r.path = Array.from({ length: 40 }, (_, i) => ({ x: 0.27, y: 0, z: -i * 0.3 }));
    m.recordShot(r);
    expect(m.oil.units[10][9]).toBeLessThan(before);
  });

  it('lane pairs: frames alternate lanes, alternate bowlers start on opposite lanes, each lane wears on its own', () => {
    const m = new Match([setup('A'), setup('B')], 'house-40', { pair: true });
    const lanes: string[] = [];
    const track = Array.from({ length: 40 }, (_, i) => ({ x: 0.27, y: 0, z: -i * 0.3 }));
    // Two frames each: A on lane 0 then 1; B on lane 1 then 0. Strikes keep it to one ball a frame.
    for (let i = 0; i < 4; i++) {
      lanes.push(`${m.current}:${m.laneIndex()}`);
      const r = shot([]);
      r.path = track;
      m.recordShot(r);
    }
    expect(lanes).toEqual(['0:0', '1:1', '0:1', '1:0']);
    // Two balls on each lane: both wore down equally, and the same as two balls on one lane would.
    const single = new Match([setup('A')], 'house-40');
    for (let i = 0; i < 2; i++) {
      const r = shot([]);
      r.path = track;
      single.recordShot(r);
    }
    expect(m.oils[0].units[10]).toEqual(single.oil.units[10]);
    expect(m.oils[1].units[10]).toEqual(single.oil.units[10]);
    // Restoring with the same option gives the same lanes and oil.
    expect(new Match([setup('A')], 'house-40').pair).toBe(false);
  });
});
