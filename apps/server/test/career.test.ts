import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { BALLS, getEvent, SPONSORS, STARTING_MONEY, xpForLevel, type ShotRecord } from '@pinaction/core';
import { createTestApp } from './helpers';

let t: Awaited<ReturnType<typeof createTestApp>>;
let app: FastifyInstance;
beforeAll(async () => {
  t = await createTestApp();
  app = t.app;
});
afterAll(async () => t.close());

const ME = 'career@example.com';
const api = (method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown, user = ME) =>
  app.inject({ method, url, payload: body as object, headers: { 'x-test-user': user } });
const STRIKE: ShotRecord = { standing: [], placements: [], gutter: false, track: [] };
const NINE: ShotRecord = { standing: [10], placements: [{ num: 10, x: 0.45, z: -19 }], gutter: false, track: [] };
const MISS: ShotRecord = { standing: [10], placements: [{ num: 10, x: 0.45, z: -19 }], gutter: false, track: [] };

/** Bowls a whole game into the given server game. */
async function bowlGame(gameId: string, records: ShotRecord[], user = ME) {
  for (const [seq, record] of records.entries()) {
    const r = await api('POST', `/api/games/${gameId}/rolls`, { seq, record }, user);
    expect(r.statusCode, r.body).toBe(200);
  }
}
const ninetyGame = Array.from({ length: 20 }, (_, i) => (i % 2 ? MISS : NINE));
const career = async (user = ME) => (await api('GET', '/api/career', undefined, user)).json().career;

describe('career', () => {
  it('starts with no career, then creates one with starter balls and money', async () => {
    expect(await career()).toBeNull();
    const res = await api('POST', '/api/career', { styleId: 'cranker', hand: 'left' });
    expect(res.statusCode).toBe(201);
    const c = res.json().career;
    expect(c.state).toMatchObject({ level: 1, money: 150, styleId: 'cranker', hand: 'left' });
    expect(c.arsenal.map((b: { ballId: string }) => b.ballId)).toEqual(['house-plastic', 'hybrid-benchmark']);
    expect(c.events.find((e: { id: string }) => e.id === 'league-night').blockedBy).toBeNull();
    expect(c.events.find((e: { id: string }) => e.id === 'pro-tour-final').blockedBy).toMatch(/level/);
    expect((await api('POST', '/api/career', { styleId: 'cranker', hand: 'left' })).statusCode).toBe(409);
  });

  it('buys, resurfaces, redrills and sells balls, charging money', async () => {
    const buy = await api('POST', '/api/career/balls', { ballId: 'urethane-classic', layout: { pinToPapIn: 5, drillAngleDeg: 45 } });
    expect(buy.statusCode, buy.body).toBe(200);
    let c = buy.json().career;
    expect(c.state.money).toBe(150 - 90);
    const ball = c.arsenal.find((b: { ballId: string }) => b.ballId === 'urethane-classic');
    c = (await api('POST', `/api/career/balls/${ball.id}/resurface`, { grit: 1000 })).json().career;
    expect(c.state.money).toBe(60 - 15);
    expect(c.arsenal.find((b: { id: string }) => b.id === ball.id).grit).toBe(1000);
    c = (await api('POST', `/api/career/balls/${ball.id}/redrill`, { layout: { pinToPapIn: 3.375, drillAngleDeg: 30 } })).json().career;
    expect(c.state.money).toBe(45 - 40);
    c = (await api('DELETE', `/api/career/balls/${ball.id}`)).json().career;
    expect(c.state.money).toBe(5 + 30);
    // Not enough money.
    const broke = await api('POST', '/api/career/balls', { ballId: 'solid-heavyoil', layout: { pinToPapIn: 4, drillAngleDeg: 50 } });
    expect(broke.statusCode).toBe(422);
    expect(broke.json().error).toMatch(/costs/);
    // Someone else's ball.
    const other = 'rival@example.com';
    await api('POST', '/api/career', { styleId: 'tweener', hand: 'right' }, other);
    const theirBall = (await career(other)).arsenal[0].id;
    expect((await api('POST', `/api/career/balls/${theirBall}/resurface`, { grit: 500 })).statusCode).toBe(404);
  });

  it('enters an event, bowls its games and gets paid, with XP and levels', async () => {
    const ev = getEvent('league-night')!;
    const before = await career();
    const enter = await api('POST', '/api/career/entry', { eventId: ev.id });
    expect(enter.statusCode, enter.body).toBe(201);
    expect((await api('POST', '/api/career/entry', { eventId: ev.id })).statusCode).toBe(409);
    for (let g = 0; g < ev.games; g++) {
      const res = await api('POST', '/api/career/entry/game');
      expect(res.statusCode, res.body).toBe(201);
      // Can't start another while this one is in progress.
      expect((await api('POST', '/api/career/entry/game')).statusCode).toBe(409);
      await bowlGame(res.json().id, Array(12).fill(STRIKE));
      const mid = await career();
      if (g < ev.games - 1) expect(mid.entry.gamesBowled).toBe(g + 1);
    }
    const after = await career();
    expect(after.entry).toBeNull();
    expect(after.state.money).toBe(before.state.money + ev.prizes[0]);
    expect(after.state.eventsWon).toBe(1);
    expect(after.recent[0]).toMatchObject({ eventId: ev.id, place: 1, prize: ev.prizes[0] });
    // Three perfect games plus a win is plenty for level 2.
    expect(after.state.level).toBeGreaterThan(1);
    expect(after.state.unspentPoints).toBeGreaterThan(0);
    expect(xpForLevel(1)).toBeGreaterThan(0);
  });

  it('spends attribute points', async () => {
    const c = await career();
    const res = await api('POST', '/api/career/points', { revs: 1 });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().career.state.attributes.revs).toBe(c.state.attributes.revs + 1);
    expect((await api('POST', '/api/career/points', { revs: 99 })).statusCode).toBe(422);
  });

  it('a poor showing pays nothing; withdrawing ends the entry and abandons the game', async () => {
    await api('POST', '/api/career/entry', { eventId: 'moonlight-doubles' });
    const money = (await career()).state.money;
    const game = (await api('POST', '/api/career/entry/game')).json().id;
    await bowlGame(game, ninetyGame);
    const after = await career();
    expect(after.recent[0].eventId).toBe('moonlight-doubles');
    expect(after.state.money).toBe(money + (after.recent[0].prize ?? 0));

    await api('POST', '/api/career/entry', { eventId: 'league-night' });
    const g2 = (await api('POST', '/api/career/entry/game')).json().id;
    expect((await api('POST', '/api/career/entry/withdraw')).statusCode).toBe(200);
    expect((await api('GET', `/api/games/${g2}`)).json().game.status).toBe('abandoned');
    expect((await api('POST', '/api/career/entry/withdraw')).statusCode).toBe(404);
  });

  it('validates input', async () => {
    expect((await api('POST', '/api/career/entry', { eventId: 'nope' })).statusCode).toBe(400);
    expect(
      (await api('POST', '/api/career/balls', { ballId: 'house-plastic', layout: { pinToPapIn: 99, drillAngleDeg: 45 } })).statusCode,
    ).toBe(400);
    expect((await api('POST', '/api/career/points', { luck: 5 })).statusCode).toBe(400);
  });

  it('a major: after qualifying, the top five bowl a stepladder; the ladder decides the place and the prize', async () => {
    const user = 'major@example.com';
    expect((await api('POST', '/api/career', { styleId: 'tweener', hand: 'right' }, user)).statusCode).toBe(201);
    // Jump ahead: level 7 with money for the entry.
    await t.pool.query(
      `update careers set state = jsonb_set(jsonb_set(state, '{level}', '7'), '{money}', '5000') where user_id = (select id from users where email = $1)`,
      [user],
    );
    const ev = getEvent('state-champs')!;
    expect((await api('POST', '/api/career/entry', { eventId: ev.id }, user)).statusCode).toBe(201);
    // Perfect qualifying: top seed, waiting for the title match.
    for (let g = 0; g < ev.games; g++) {
      const res = await api('POST', '/api/career/entry/game', undefined, user);
      expect(res.statusCode, res.body).toBe(201);
      await bowlGame(res.json().id, Array(12).fill(STRIKE), user);
    }
    let c = await career(user);
    expect(c.entry).toMatchObject({ gamesBowled: ev.games, stillToBowl: 1 });
    expect(c.entry.ladder.matches.map((m: { name: string }) => m.name)).toEqual(['Match 1', 'Match 2', 'Match 3', 'Title match']);
    expect(c.entry.ladder.matches[3].b).toMatchObject({ isPlayer: true, seed: 1, name: c.entry.standings[0].name });
    expect(c.entry.ladder.playerToBowl).toBe(true);

    // The title match: a perfect game wins it.
    const final = await api('POST', '/api/career/entry/game', undefined, user);
    expect(final.statusCode, final.body).toBe(201);
    await bowlGame(final.json().id, Array(12).fill(STRIKE), user);
    c = await career(user);
    expect(c.entry).toBeNull();
    expect(c.recent[0]).toMatchObject({ eventId: ev.id, place: 1, prize: ev.prizes[0] });
    expect((await api('POST', '/api/career/entry/game', undefined, user)).statusCode).toBe(404);
  });

  it('contracts: offers once noticed, signing pays, the sponsor discounts their balls, and an event without their ball is a strike', async () => {
    const user = 'sponsored@example.com';
    expect((await api('POST', '/api/career', { styleId: 'tweener', hand: 'right' }, user)).statusCode).toBe(201);
    expect((await career(user)).offers).toEqual([]); // not noticed yet
    await t.pool.query(
      `update careers set state = jsonb_set(state, '{level}', '3') where user_id = (select id from users where email = $1)`,
      [user],
    );
    let c = await career(user);
    expect(c.offers.length).toBeGreaterThanOrEqual(2);
    const offer = c.offers[0];
    expect((await api('POST', '/api/career/contract', { offerId: 'nope' }, user)).statusCode).toBe(409);
    const signed = await api('POST', '/api/career/contract', { offerId: offer.id }, user);
    expect(signed.statusCode, signed.body).toBe(200);
    c = signed.json().career;
    expect(c.state.contract).toMatchObject({ sponsorId: offer.sponsorId, eventsDone: 0 });
    expect(c.state.money).toBe(STARTING_MONEY + offer.signingBonus);
    expect(c.offers).toEqual([]);

    // Their ball costs less.
    const brand = SPONSORS.find((x) => x.id === offer.sponsorId)!.brand;
    const ball = BALLS.find((b) => b.brand === brand && (b.price ?? 0) > 0 && (b.price ?? 0) <= c.state.money)!;
    const before = c.state.money;
    const bought = await api('POST', '/api/career/balls', { ballId: ball.id, layout: { pinToPapIn: 4.5, drillAngleDeg: 45 } }, user);
    expect(bought.statusCode, bought.body).toBe(200);
    expect(bought.json().career.state.money).toBe(before - Math.round(ball.price! * (1 - offer.discountPct / 100)));

    // An event bowled with no throws of their ball: unpaid, a strike.
    const ev = getEvent('league-night')!;
    expect((await api('POST', '/api/career/entry', { eventId: ev.id }, user)).statusCode).toBe(201);
    for (let g = 0; g < ev.games; g++)
      await bowlGame((await api('POST', '/api/career/entry/game', undefined, user)).json().id, ninetyGame, user);
    c = await career(user);
    expect(c.state.contract).toMatchObject({ eventsDone: 1, strikes: 1, earned: offer.signingBonus });

    const released = await api('POST', '/api/career/contract/release', {}, user);
    expect(released.json().career.state.contract).toBeNull();
    expect(released.json().career.state.contractHistory[0]).toMatchObject({ sponsorId: offer.sponsorId, outcome: 'released' });
    expect((await api('POST', '/api/career/contract/release', {}, user)).statusCode).toBe(409);
  });
});
