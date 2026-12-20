import { describe, expect, it } from 'vitest';
import { BALLS, CATALOGUE, COVER_PHYSICS, getBall, HOUSE_BALLS } from '../src/index';
import { makeSim, TWEENER } from './helpers';

describe('ball catalogue', () => {
  it('has unique ids and sane published specs with sources', () => {
    expect(new Set(BALLS.map((b) => b.id)).size).toBe(BALLS.length);
    expect(CATALOGUE.length).toBeGreaterThanOrEqual(150);
    expect(CATALOGUE.filter((b) => b.specFrom === 'retailer').length).toBeLessThan(5);
    for (const b of CATALOGUE) {
      expect(b.rg, b.id).toBeGreaterThanOrEqual(2.4);
      expect(b.rg, b.id).toBeLessThanOrEqual(2.85);
      expect(b.differential, b.id).toBeLessThanOrEqual(0.07);
      expect(COVER_PHYSICS[b.coverstock], b.id).toBeDefined();
      expect(b.sourceUrl, b.id).toMatch(/^https:\/\//);
      expect(b.price, b.id).toBeGreaterThan(0);
      if (b.coreType === 'symmetric') expect(b.massBias ?? null, b.id).toBeNull();
    }
  });

  it('keeps the house balls first and finds balls by id', () => {
    expect(BALLS.slice(0, HOUSE_BALLS.length)).toEqual(HOUSE_BALLS);
    expect(getBall('storm-ion-max').name).toBe('Ion Max');
    expect(getBall('no-such-ball')).toBe(HOUSE_BALLS[0]);
  });

  it('every catalogue ball can be thrown', async () => {
    const sim = await makeSim();
    for (const b of CATALOGUE) expect(sim.simulateToPins({ ...TWEENER, ballId: b.id }).impactSpeedMph, b.id).toBeGreaterThan(10);
  });

  it('a strong asymmetric solid hooks more than a polyester spare ball', async () => {
    const sim = await makeSim();
    const strong = sim.simulateToPins({ ...TWEENER, targetBoard: 11, ballId: 'storm-ion-max' });
    const spare = sim.simulateToPins({ ...TWEENER, targetBoard: 11, ballId: 'storm-ice-storm' });
    expect(strong.boardAtPins - strong.boardAtArrows).toBeGreaterThan(spare.boardAtPins - spare.boardAtArrows + 5);
  });
});

describe('ball ratings', () => {
  it('are up to date with the physics (re-run scripts/ratings.ts after physics changes)', async () => {
    const { initPhysics, measureAllRatings, BALL_RATINGS } = await import('../src/index');
    const fresh = measureAllRatings(await initPhysics());
    expect(Object.keys(BALL_RATINGS).sort()).toEqual(Object.keys(fresh).sort());
    for (const [id, r] of Object.entries(fresh)) {
      for (const k of ['hook', 'length', 'backend'] as const)
        expect(Math.abs(BALL_RATINGS[id][k] - r[k]), `${id} ${k}`).toBeLessThanOrEqual(1);
    }
  }, 60_000);

  it('rank covers the way real balls rank: reactive > urethane > plastic for hook', async () => {
    const { BALL_RATINGS, BALLS } = await import('../src/index');
    const avg = (cover: string) => {
      const xs = BALLS.filter((b) => b.coverstock === cover).map((b) => BALL_RATINGS[b.id].hook);
      return xs.reduce((a, b) => a + b, 0) / xs.length;
    };
    expect(avg('solid-reactive')).toBeGreaterThan(avg('pearl-reactive'));
    expect(avg('pearl-reactive')).toBeGreaterThan(avg('urethane'));
    expect(avg('urethane')).toBeGreaterThan(avg('plastic'));
  });
});
