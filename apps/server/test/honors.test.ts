import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ShotRecord } from '@pinaction/core';
import { createTestApp } from './helpers';

let t: Awaited<ReturnType<typeof createTestApp>>;
let app: FastifyInstance;
beforeAll(async () => {
  t = await createTestApp();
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

async function bowlGame(records: ShotRecord[]) {
  const id = (
    await api('POST', '/api/games', {
      patternId: 'house-40',
      players: [{ name: 'Me', styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers: false, isMe: true }],
    })
  ).json().id;
  for (const [seq, record] of records.entries())
    expect((await api('POST', `/api/games/${id}/rolls`, { seq, record })).statusCode).toBe(200);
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
});
