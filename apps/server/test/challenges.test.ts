import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp } from './helpers';
import { findChallenge } from '../src/challenges';

let t: Awaited<ReturnType<typeof createTestApp>>;
let app: FastifyInstance;
beforeAll(async () => {
  t = await createTestApp();
  app = t.app;
});
afterAll(async () => t.close());

const api = (method: 'GET' | 'POST', url: string, user: string, body?: unknown) =>
  app.inject({ method, url, payload: body as object, headers: { 'x-test-user': user } });

describe('challenges', () => {
  it('scores attempts on the server and tracks bests', async () => {
    // Corner pins: 10 balls, alternating 10 pin and 7 pin.
    const standing = Array.from({ length: 10 }, (_, i) => (i < 7 ? [] : [i % 2 === 0 ? 10 : 7]));
    const res = await api('POST', '/api/challenges/corner-pins/attempts', 'ana@example.com', { standing });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ score: 7, previousBest: null, newBest: true });
    const worse = await api('POST', '/api/challenges/corner-pins/attempts', 'ana@example.com', {
      standing: Array(10)
        .fill([])
        .map((_, i) => (i < 3 ? [] : [i % 2 === 0 ? 10 : 7])),
    });
    expect(worse.json()).toMatchObject({ score: 3, previousBest: 7, newBest: false });
    expect((await api('GET', '/api/challenges', 'ana@example.com')).json().bests['corner-pins']).toBe(7);
  });

  it('rejects impossible or incomplete attempts', async () => {
    expect(
      (await api('POST', '/api/challenges/corner-pins/attempts', 'ana@example.com', { standing: Array(10).fill([1]) })).statusCode,
    ).toBe(422);
    expect((await api('POST', '/api/challenges/corner-pins/attempts', 'ana@example.com', { standing: [[]] })).statusCode).toBe(422);
    expect((await api('POST', '/api/challenges/nope/attempts', 'ana@example.com', { standing: [[]] })).statusCode).toBe(404);
  });

  it('ranks each player by their best score', async () => {
    const strikes = (n: number) => Array.from({ length: 12 }, (_, i) => (i < n ? [] : [10]));
    await api('POST', '/api/challenges/strike-streak/attempts', 'bo@example.com', { standing: strikes(3) }); // 1+2+2 = 5
    await api('POST', '/api/challenges/strike-streak/attempts', 'bo@example.com', { standing: strikes(6) }); // 11
    await api('POST', '/api/challenges/strike-streak/attempts', 'cy@example.com', { standing: strikes(4) }); // 7
    const board = (await api('GET', '/api/challenges/strike-streak/leaderboard', 'cy@example.com')).json().leaderboard;
    expect(board).toEqual([
      { name: 'Bo', score: 11 },
      { name: 'Cy', score: 7 },
    ]);
  });

  it('daily challenges are only open around their day', async () => {
    const today = new Date().toISOString().slice(0, 10);
    expect(findChallenge(`daily-${today}`).id).toBe(`daily-${today}`);
    expect(() => findChallenge('daily-2001-01-01')).toThrow(/closed/);
    const def = findChallenge(`daily-${today}`);
    const res = await api('POST', `/api/challenges/daily-${today}/attempts`, 'ana@example.com', { standing: Array(def.balls).fill([]) });
    expect(res.statusCode, res.body).toBe(201);
  });
});
