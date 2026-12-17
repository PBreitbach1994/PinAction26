import { describe, expect, it } from 'vitest';
import {
  CHALLENGES,
  challengePlacements,
  challengeRack,
  dailyChallenge,
  getChallenge,
  maxChallengeScore,
  scoreChallenge,
  OIL_PATTERNS,
  LaneSim,
  createOilGrid,
  getOilPattern,
  initPhysics,
} from '../src/index';
import { TWEENER } from './helpers';

describe('challenges', () => {
  it('have unique ids, valid patterns and racks', () => {
    expect(new Set(CHALLENGES.map((c) => c.id)).size).toBe(CHALLENGES.length);
    for (const c of CHALLENGES) {
      expect(OIL_PATTERNS.some((p) => p.id === c.patternId)).toBe(true);
      expect(c.gold).toBeLessThanOrEqual(maxChallengeScore(c));
      for (let i = 0; i < c.balls; i++) expect(challengeRack(c, i).length).toBeGreaterThan(0);
    }
  });

  it('scores spares, exact counts and strike streaks', () => {
    const corner = getChallenge('corner-pins')!;
    expect(scoreChallenge(corner, [[], [7], []]).perBall).toEqual([1, 0, 1]);
    const exact = getChallenge('exactly-seven')!;
    expect(scoreChallenge(exact, [[8, 9, 10], [10], []]).perBall).toEqual([1, 0, 0]);
    const streak = getChallenge('strike-streak')!;
    expect(scoreChallenge(streak, [[], [], [], [10], []]).perBall).toEqual([1, 2, 2, 0, 1]);
    expect(maxChallengeScore(streak)).toBe(23);
    expect(scoreChallenge(streak, Array(12).fill([])).total).toBe(23);
  });

  it('rejects impossible results', () => {
    const corner = getChallenge('corner-pins')!;
    expect(() => scoreChallenge(corner, [[1]])).toThrow(/not standing/);
    expect(() => scoreChallenge(corner, Array(11).fill([]))).toThrow(/balls/);
  });

  it('racks only the leave, on the real pin spots', async () => {
    const R = await initPhysics();
    const sim = new LaneSim(R, createOilGrid(getOilPattern('house-40')));
    sim.setPins(challengePlacements(getChallenge('corner-pins')!, 0));
    for (let i = 0; i < 240; i++) sim.step();
    expect(sim.result().standing).toEqual([10]);
    // A straight shot down the middle misses the 10 pin entirely.
    sim.setPins(challengePlacements(getChallenge('corner-pins')!, 0));
    expect(
      sim.simulateShot({ ...TWEENER, ballId: 'house-plastic', laydownBoard: 20, targetBoard: 20, revRpm: 100, axisRotationDeg: 0 })
        .standing,
    ).toEqual([10]);
  });

  it('the daily challenge is the same for everyone on a day and changes between days', () => {
    expect(dailyChallenge('2026-12-17')).toEqual(dailyChallenge('2026-12-17'));
    const days = Array.from({ length: 14 }, (_, i) => dailyChallenge(`2026-12-${String(i + 1).padStart(2, '0')}`));
    expect(new Set(days.map((d) => JSON.stringify({ k: d.kind, p: d.patternId, l: d.leaves, t: d.target }))).size).toBeGreaterThan(5);
    expect(() => dailyChallenge('yesterday')).toThrow();
  });
});
