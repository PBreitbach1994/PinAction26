import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ShotRecord } from '@pinaction/core';
import { DEFAULT_LOOK as LOOK } from '@pinaction/core';
import { createTestApp } from './helpers';
import { migrate } from '../src/db';
import { defaultDisplayName } from '../src/repo';

let t: Awaited<ReturnType<typeof createTestApp>>;
let app: FastifyInstance;
beforeAll(async () => {
  t = await createTestApp();
  app = t.app;
});
afterAll(async () => t.close());

const ME = 'pat.smith@example.com';
const OTHER = 'someone@example.com';

function api(method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown, user: string | null = ME) {
  return app.inject({ method, url, payload: body as object, headers: user ? { 'x-test-user': user } : {} });
}

const player = (name: string, isMe = false) => ({
  name,
  styleId: 'tweener',
  hand: 'right',
  ballId: 'hybrid-benchmark',
  bumpers: false,
  isMe,
});
const STRIKE: ShotRecord = { standing: [], placements: [], gutter: false, track: [{ x: 0.1, z: -0.5 }] };
const leave = (pins: number[]): ShotRecord => ({
  standing: pins,
  placements: pins.map((num) => ({ num, x: 0, z: -18.5 })),
  gutter: false,
  track: [],
});
const GUTTER: ShotRecord = { ...leave([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), gutter: true };

async function newGame(players = [player('Pat', true)], user = ME) {
  const res = await api('POST', '/api/games', { patternId: 'house-40', players }, user);
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

async function bowl(id: string, records: ShotRecord[], start = 0) {
  let last;
  for (const [i, record] of records.entries()) {
    last = await api('POST', `/api/games/${id}/rolls`, { seq: start + i, record });
    expect(last.statusCode, last.body).toBe(200);
  }
  return last!.json();
}

describe('sign-in', () => {
  it('rejects requests without a signed-in user', async () => {
    expect((await api('GET', '/api/me', undefined, null)).statusCode).toBe(401);
    expect((await api('POST', '/api/games', {}, null)).statusCode).toBe(401);
  });

  it('says so when sign-in is not set up yet', async () => {
    const off = await createTestApp(false);
    const res = await off.app.inject({ method: 'GET', url: '/api/me', headers: { 'x-test-user': ME } });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toMatch(/not set up/);
    expect((await off.app.inject({ method: 'GET', url: '/api/health' })).json()).toMatchObject({
      ok: true,
      signIn: false,
      version: 'unknown',
    });
    await off.close();
  });

  it('the login link just sends people back to the game', async () => {
    const res = await api('GET', '/api/auth/login');
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/');
  });
});

describe('profile', () => {
  it('creates the profile on first visit with a friendly name', async () => {
    const res = await api('GET', '/api/me');
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ email: ME, displayName: 'Pat Smith', preferences: {} });
    expect(defaultDisplayName('x_y+z@a.b')).toBe('X Y Z');
  });

  it('updates name and preferences, and validates them', async () => {
    const ok = await api('PATCH', '/api/me', { displayName: '  Big Pat ', preferences: { styleId: 'cranker', hand: 'left' } });
    expect(ok.json().user).toMatchObject({ displayName: 'Big Pat', preferences: { styleId: 'cranker', hand: 'left' } });
    // A bowler's look (jersey...) is kept with the account.
    const look = { ...LOOK, pattern: 'stripes', number: 7, backName: 'PAT' };
    const withLook = await api('PATCH', '/api/me', { preferences: { styleId: 'cranker', hand: 'left', look } });
    expect(withLook.json().user.preferences.look).toEqual(look);
    for (const bad of [
      { displayName: '' },
      { displayName: 'x'.repeat(25) },
      { displayName: 'a\u0007b' },
      { preferences: { styleId: 'nope' } },
      { preferences: { admin: true } },
      { preferences: { look: { ...LOOK, jersey: 'red' } } },
      { preferences: { look: { ...LOOK, backName: '<b>' } } },
      { preferences: { look: { ...LOOK, number: 100 } } },
      { email: 'x@y' },
    ]) {
      expect((await api('PATCH', '/api/me', bad)).statusCode, JSON.stringify(bad)).toBe(400);
    }
  });
});

describe('games', () => {
  it('validates new games', async () => {
    const bad = [
      { patternId: 'nope', players: [player('A')] },
      { patternId: 'house-40', players: [] },
      { patternId: 'house-40', players: Array.from({ length: 5 }, (_, i) => player(`P${i}`)) },
      { patternId: 'house-40', players: [player('A', true), player('B', true)] },
      { patternId: 'house-40', players: [{ ...player('A'), styleId: 'robot' }] },
    ];
    for (const body of bad) expect((await api('POST', '/api/games', body)).statusCode, JSON.stringify(body)).toBe(400);
  });

  it('saves a perfect game and computes the score on the server', async () => {
    const id = await newGame();
    const result = await bowl(id, Array(12).fill(STRIKE));
    expect(result.complete).toBe(true);
    expect(result.totals[0][9]).toBe(300);
    const game = (await api('GET', `/api/games/${id}`)).json().game;
    expect(game.status).toBe('complete');
    expect(game.rolls).toHaveLength(12);
    expect(game.players[0]).toMatchObject({ name: 'Pat', isMe: true });
  });

  it('enforces turn order and records which bowler threw each ball', async () => {
    const id = await newGame([player('Pat', true), player('Guest')]);
    await bowl(id, [leave([7]), leave([]), STRIKE]); // Pat 9/, Guest X
    const { rows } = await t.pool.query('select seq, slot, frame from rolls where game_id = $1 order by seq', [id]);
    expect(rows).toEqual([
      { seq: 0, slot: 0, frame: 0 },
      { seq: 1, slot: 0, frame: 0 },
      { seq: 2, slot: 1, frame: 0 },
    ]);
  });

  it('rejects impossible balls', async () => {
    const id = await newGame();
    await bowl(id, [leave([7, 10])]);
    // Pin 5 was already down.
    const res = await api('POST', `/api/games/${id}/rolls`, { seq: 1, record: leave([5]) });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/not standing/);
  });

  it('makes retries safe and refuses out-of-order balls', async () => {
    const id = await newGame();
    await bowl(id, [GUTTER]);
    const again = await api('POST', `/api/games/${id}/rolls`, { seq: 0, record: GUTTER });
    expect(again.statusCode).toBe(200);
    expect(again.json().duplicate).toBe(true);
    expect((await api('POST', `/api/games/${id}/rolls`, { seq: 0, record: STRIKE })).statusCode).toBe(409);
    expect((await api('POST', `/api/games/${id}/rolls`, { seq: 5, record: STRIKE })).statusCode).toBe(409);
  });

  it('handles two copies of the same ball arriving at once', async () => {
    const id = await newGame();
    const [a, b] = await Promise.all([
      api('POST', `/api/games/${id}/rolls`, { seq: 0, record: STRIKE }),
      api('POST', `/api/games/${id}/rolls`, { seq: 0, record: STRIKE }),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect([a.json().duplicate, b.json().duplicate].sort()).toEqual([false, true]);
    expect((await t.pool.query('select count(*)::int as n from rolls where game_id = $1', [id])).rows[0].n).toBe(1);
  });

  it("keeps other people's games private", async () => {
    const id = await newGame();
    expect((await api('GET', `/api/games/${id}`, undefined, OTHER)).statusCode).toBe(404);
    expect((await api('POST', `/api/games/${id}/rolls`, { seq: 0, record: STRIKE }, OTHER)).statusCode).toBe(404);
    expect((await api('POST', `/api/games/${id}/abandon`, undefined, OTHER)).statusCode).toBe(404);
    expect((await api('GET', '/api/games/not-a-uuid')).statusCode).toBe(400);
    const theirs = (await api('GET', '/api/games', undefined, OTHER)).json().games;
    expect(theirs.find((g: { id: string }) => g.id === id)).toBeUndefined();
  });

  it('abandons a game in progress and then refuses more balls', async () => {
    const id = await newGame();
    expect((await api('POST', `/api/games/${id}/abandon`)).statusCode).toBe(204);
    expect((await api('POST', `/api/games/${id}/rolls`, { seq: 0, record: STRIKE })).statusCode).toBe(409);
    expect((await api('POST', `/api/games/${id}/abandon`)).statusCode).toBe(409);
  });

  it('lists games newest first, filtered by status', async () => {
    const inProgress = await newGame();
    const list = (await api('GET', '/api/games?status=in_progress&limit=50')).json().games;
    expect(list[0].id).toBe(inProgress);
    expect(list.every((g: { status: string }) => g.status === 'in_progress')).toBe(true);
    expect((await api('GET', '/api/games?limit=500')).statusCode).toBe(400);
  });
});

describe('stats', () => {
  it("averages the signed-in bowler's completed games (truncated, like a real average)", async () => {
    const user = 'stats@example.com';
    const play = async (records: ShotRecord[], players = [player('Me', true)]) => {
      const res = await api('POST', '/api/games', { patternId: 'house-40', players }, user);
      const id = res.json().id;
      for (const [seq, record] of records.entries()) {
        const r = await api('POST', `/api/games/${id}/rolls`, { seq, record }, user);
        expect(r.statusCode, r.body).toBe(200);
      }
    };
    await play(Array(12).fill(STRIKE)); // 300
    await play(Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? leave([10]) : leave([10])))); // 9- every frame = 90
    // A guest's game doesn't count towards my stats.
    await play(Array(12).fill(STRIKE), [player('Guest')]);
    const stats = (await api('GET', '/api/me/stats', undefined, user)).json().stats;
    expect(stats).toMatchObject({ games: 2, average: 195, highGame: 300, lowGame: 90, strikes: 12, opens: 10 });
    expect(stats.strikePct).toBe(Math.round((12 / 22) * 100));
    expect(stats.recent.map((r: { score: number }) => r.score)).toEqual([90, 300]);
  });

  it('is empty for a new bowler', async () => {
    const stats = (await api('GET', '/api/me/stats', undefined, 'new@example.com')).json().stats;
    expect(stats).toMatchObject({ games: 0, average: null, highGame: null, strikePct: null, recent: [] });
  });
});

describe('migrations', () => {
  it('are idempotent', async () => {
    expect(await migrate(t.pool)).toEqual([]);
  });
});
