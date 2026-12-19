import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ShotRecord } from '@pinaction/core';
import { createTestApp } from './helpers';

let t: Awaited<ReturnType<typeof createTestApp>>;
let app: FastifyInstance;
beforeAll(async () => {
  t = await createTestApp(true, false, { recordsCacheMs: 0 });
  app = t.app;
});
afterAll(async () => t.close());

const ME = 'honors@example.com';
const api = (method: 'GET' | 'POST', url: string, body?: unknown) =>
  app.inject({ method, url, payload: body as object, headers: { 'x-test-user': ME } });
const STRIKE: ShotRecord = { standing: [], placements: [], gutter: false, track: [] };
const leave = (pins: number[]): ShotRecord => ({
  standing: pins,
  placements: pins.map((num) => ({ num, x: 0, z: -18.5 })),
  gutter: false,
  track: [],
});

async function bowlGame(records: ShotRecord[], user = ME, bumpers = false) {
  const as = (method: 'GET' | 'POST', url: string, body?: unknown) =>
    app.inject({ method, url, payload: body as object, headers: { 'x-test-user': user } });
  const id = (
    await as('POST', '/api/games', {
      patternId: 'house-40',
      players: [{ name: 'Me', styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers, isMe: true }],
    })
  ).json().id;
  for (const [seq, record] of records.entries()) expect((await as('POST', `/api/games/${id}/rolls`, { seq, record })).statusCode).toBe(200);
  return id;
}

describe('honor scores', () => {
  it('finds 300s, 11 in a row, series and milestones from the games themselves', async () => {
    expect((await api('GET', '/api/me/honors')).json()).toMatchObject({ honors: [], stats: { games: 0 } });
    const perfect = await bowlGame(Array(12).fill(STRIKE));
    // A 9 and the spare, then eleven strikes: 290.
    await bowlGame([leave([10]), STRIKE, ...Array(11).fill(STRIKE)]);
    await bowlGame(Array(12).fill(STRIKE));
    const res = (await api('GET', '/api/me/honors')).json();
    const ids = res.honors.map((h: { id: string }) => h.id).sort();
    expect(ids).toEqual(['eleven-in-a-row', 'first-200', 'first-250', 'perfect', 'perfect', 'series-800']);
    expect(res.honors.find((h: { id: string }) => h.id === 'series-800')).toMatchObject({ score: 890 });
    expect(res.honors.find((h: { id: string }) => h.id === 'first-200')).toMatchObject({ score: 300, gameIds: [perfect] });
    expect(res.stats).toMatchObject({
      games: 3,
      cleanGames: 3,
      games200: 3,
      games250: 3,
      longestStreak: 12,
      sparePct: 100,
      singlePinPct: 100,
    });
  });

  it('the house records and honor board cover every bowler, and bumpers games do not count', async () => {
    // Another bowler: a 300 with bumpers (not a record) and a 9-pin-a-frame 90.
    await bowlGame(Array(12).fill(STRIKE), 'bumpy@example.com', true);
    const ninety = Array.from({ length: 10 }, () => [leave([10]), leave([10])]).flat();
    await bowlGame(ninety, 'bumpy@example.com');
    const r = (await api('GET', '/api/records')).json();
    expect(r.highGame.allTime.map((e: { score: number }) => e.score)).toEqual([300, 300, 290, 90]);
    expect(r.highGame.allTime[0]).toMatchObject({ name: expect.any(String), gameIds: [expect.any(String)] });
    expect(r.highGame.month).toHaveLength(4);
    expect(r.highSeries.allTime.map((e: { score: number }) => e.score)).toEqual([890]);
    const roll = r.honorRoll.map((h: { id: string }) => h.id).sort();
    // The bumpers 300 isn't on the board; milestones aren't honor scores.
    expect(roll).toEqual(['eleven-in-a-row', 'perfect', 'perfect', 'series-800']);
    expect((await app.inject({ method: 'GET', url: '/api/records' })).statusCode).toBe(401);
  });
});
