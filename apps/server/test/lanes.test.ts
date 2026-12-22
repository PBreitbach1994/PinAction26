import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createOilGrid, getEvent, getOilPattern, liveStandings, Match, type LanePrep, type ShotRecord } from '@pinaction/core';
import { createTestApp } from './helpers';

let t: Awaited<ReturnType<typeof createTestApp>>;
let app: FastifyInstance;
beforeAll(async () => {
  t = await createTestApp();
  app = t.app;
});
afterAll(async () => t.close());

const api = (method: 'GET' | 'POST', url: string, user: string, body?: unknown) =>
  app.inject({ method, url, payload: body as object, headers: { 'x-test-user': user } });
const STRIKE: ShotRecord = { standing: [], placements: [], gutter: false, track: [] };
const NINE: ShotRecord = { standing: [10], placements: [{ num: 10, x: 0.45, z: -19 }], gutter: false, track: [] };
const setup = { styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark' };
const strikes = Array<ShotRecord>(12).fill(STRIKE);

async function bowl(user: string, gameId: string, records: ShotRecord[], from = 0) {
  for (const [i, record] of records.entries()) {
    const res = await api('POST', `/api/games/${gameId}/rolls`, user, { seq: from + i, record });
    expect(res.statusCode, res.body).toBe(200);
  }
}
interface Game {
  lane: number;
  pair: boolean;
  prep: LanePrep;
  patternId: string;
  players: never[];
}
const game = async (user: string, id: string) => (await api('GET', `/api/games/${id}`, user)).json().game as Game;
const field = async (user: string, id: string) => (await api('GET', `/api/games/${id}/field`, user)).json().field;
const oilOn = (g: Game) =>
  new Match(g.players, g.patternId, { pair: g.pair, prep: g.prep }).oils.reduce(
    (s, o) => s + o.units.reduce((a, r) => a + r.reduce((x, y) => x + y, 0), 0),
    0,
  );
const freshOil = (id: string) => 2 * createOilGrid(getOilPattern(id)).units.reduce((a, r) => a + r.reduce((x, y) => x + y, 0), 0);

describe('career lanes', () => {
  it('league night: one pair all night, and the oil never goes back to fresh', async () => {
    const me = 'night@example.com';
    await api('POST', '/api/career', me, { styleId: 'tweener', hand: 'right' });
    await api('POST', '/api/career/entry', me, { eventId: 'league-night' });
    const seen: Game[] = [];
    for (let i = 0; i < 2; i++) {
      const id = (await api('POST', '/api/career/entry/game', me)).json().id;
      seen.push(await game(me, id));
      await bowl(me, id, strikes);
    }
    const [g1, g2] = seen;
    expect(g1.pair).toBe(true);
    expect(g1.prep.traffic!.bowlers).toBeGreaterThanOrEqual(4);
    expect(g1.prep.traffic!.bowlers).toBeLessThanOrEqual(6);
    expect(oilOn(g1)).toBeCloseTo(freshOil(g1.patternId), 1);
    expect(g2.lane).toBe(g1.lane);
    expect(g2.prep.oil).toBeTruthy();
    expect(oilOn(g2)).toBeLessThan(oilOn(g1) * 0.95);
  });

  it('a tournament: another pair each game, already worn by the bowlers before you', async () => {
    const me = 'mover@example.com';
    await api('POST', '/api/career', me, { styleId: 'tweener', hand: 'right' });
    await api('POST', '/api/career/entry', me, { eventId: 'moonlight-doubles' });
    const ev = getEvent('moonlight-doubles')!;
    // Its first event is one game; use a longer one if so.
    const eventId = ev.games > 1 ? ev.id : 'city-open';
    if (eventId !== ev.id) {
      await api('POST', '/api/career/entry/withdraw', me);
      await t.pool.query(
        `update careers set state = jsonb_set(jsonb_set(jsonb_set(state, '{level}', '9'), '{money}', '5000'), '{season,week}', to_jsonb($2::int))
          where user_id = (select id from users where email = $1)`,
        [me, Number(getEvent(eventId)!.week)],
      );
      const res = await api('POST', '/api/career/entry', me, { eventId });
      expect(res.statusCode, res.body).toBe(201);
    }
    const a = (await api('POST', '/api/career/entry/game', me)).json().id;
    await bowl(me, a, strikes);
    const b = (await api('POST', '/api/career/entry/game', me)).json().id;
    const [ga, gb] = [await game(me, a), await game(me, b)];
    expect(gb.lane).not.toBe(ga.lane);
    expect(gb.prep.oil).toBeUndefined();
    expect(oilOn(gb)).toBeLessThan(freshOil(gb.patternId) * 0.95);

    // The field: every rival's games, and it ends on the official standings.
    const f = await field(me, b);
    expect(f).toMatchObject({ kind: 'standings', before: 300, live: false });
    expect(f.rivals.length).toBe(getEvent(eventId)!.field);
    const rows = liveStandings(f, 'Me', { frames: [] });
    const official = (await api('GET', '/api/career', me)).json().career.entry.standings;
    expect(rows.map((r) => r.total)).toEqual(official.map((r: { total: number }) => r.total));
  });
});

describe('online lanes and opponents', () => {
  it("a duel: the same worn-alike pair for both, and the opponent's game only as far as your own", async () => {
    await api('GET', '/api/me', 'gus@example.com');
    await api('GET', '/api/me', 'hal@example.com');
    const hal = (await api('GET', '/api/players', 'gus@example.com')).json().players.find((p: { name: string }) => p.name === 'Hal');
    const duel = (await api('POST', '/api/duels', 'gus@example.com', { opponentId: hal.id, patternId: 'house-40' })).json().id;
    const h = (await api('POST', `/api/duels/${duel}/game`, 'hal@example.com', setup)).json().id;
    await bowl('hal@example.com', h, strikes);
    const g = (await api('POST', `/api/duels/${duel}/game`, 'gus@example.com', setup)).json().id;
    const [gh, gg] = [await game('hal@example.com', h), await game('gus@example.com', g)];
    expect({ lane: gg.lane, pair: gg.pair, prep: gg.prep }).toEqual({ lane: gh.lane, pair: gh.pair, prep: gh.prep });
    expect(gg.prep.traffic!.bowlers).toBe(2);

    let f = await field('gus@example.com', g);
    expect(f).toMatchObject({ kind: 'match', live: true, rivals: [{ name: 'Hal' }] });
    expect(f.rivals[0].game.frames.length).toBe(0);
    await bowl('gus@example.com', g, [NINE, NINE, STRIKE]);
    f = await field('gus@example.com', g);
    expect(f.rivals[0].game.frames.length).toBe(2);
    // Only for the bowler themselves.
    expect((await api('GET', `/api/games/${g}/field`, 'hal@example.com')).statusCode).toBe(404);
  });

  it('a practice game has no field and keeps plain oil', async () => {
    const player = { name: 'Me', ...setup, bumpers: false, isMe: true };
    const id = (
      await api('POST', '/api/games', 'gus@example.com', { patternId: 'house-40', lane: 7, pair: true, players: [player] })
    ).json().id;
    expect(await field('gus@example.com', id)).toBeNull();
    expect((await game('gus@example.com', id)).prep).toBeNull();
  });
});

describe('a stepladder tournament', () => {
  it('qualifying shows the field with handicap; the final is one pair for both bowlers', async () => {
    const users = ['ida@example.com', 'jon@example.com', 'kim@example.com'];
    for (const u of users) await api('GET', '/api/me', u);
    const made = await api('POST', '/api/tournaments', users[0], { name: 'Ladder', patternId: 'house-40', format: 'stepladder' });
    expect(made.statusCode, made.body).toBe(201);
    const id = made.json().id;
    for (const u of users) await api('POST', `/api/tournaments/${id}/join`, u);
    expect((await api('POST', `/api/tournaments/${id}/start`, users[0])).statusCode).toBeLessThan(300);
    const lanes: number[] = [];
    for (const [i, u] of users.entries()) {
      const q = (await api('GET', `/api/tournaments/${id}`, u)).json().tournament.myQualifier;
      const gid = (await api('POST', `/api/tournaments/${id}/matches/${q.matchId}/game`, u, setup)).json().id;
      lanes.push((await game(u, gid)).lane);
      const f = await field(u, gid);
      expect(f).toMatchObject({ kind: 'standings', cut: 5, live: true });
      expect(f.rivals.length).toBe(2);
      await bowl(u, gid, i === 0 ? strikes : Array<ShotRecord>(20).fill(NINE));
    }
    expect(new Set(lanes).size).toBe(1);
    const tt = (await api('GET', `/api/tournaments/${id}`, users[1])).json().tournament;
    const m = tt.rounds[0].matches[0];
    const a = (await api('POST', `/api/tournaments/${id}/matches/${m.id}/game`, users[1], setup)).json().id;
    const f = await field(users[1], a);
    expect(f).toMatchObject({ kind: 'match', live: true });
    expect(f.rivals.length).toBe(1);
    expect((await game(users[1], a)).prep.traffic).toMatchObject({ bowlers: 2, gamesBefore: 0 });
  });
});
