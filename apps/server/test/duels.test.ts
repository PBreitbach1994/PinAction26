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

const api = (method: 'GET' | 'POST', url: string, user: string, body?: unknown) =>
  app.inject({ method, url, payload: body as object, headers: { 'x-test-user': user } });
const STRIKE: ShotRecord = { standing: [], placements: [], gutter: false, track: [] };
const NINE: ShotRecord = { standing: [10], placements: [{ num: 10, x: 0.45, z: -19 }], gutter: false, track: [] };
const setup = { styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark' };

async function bowl(user: string, gameId: string, records: ShotRecord[]) {
  for (const [seq, record] of records.entries())
    expect((await api('POST', `/api/games/${gameId}/rolls`, user, { seq, record })).statusCode).toBe(200);
}

describe('duels', () => {
  it('two players bowl in their own time; scores show once you have bowled', async () => {
    await api('GET', '/api/me', 'eve@example.com');
    await api('GET', '/api/me', 'fay@example.com');
    const players = (await api('GET', '/api/players', 'eve@example.com')).json().players;
    expect(players.map((p: { name: string }) => p.name)).toContain('Fay');
    expect(players.map((p: { name: string }) => p.name)).not.toContain('Eve');
    const fay = players.find((p: { name: string }) => p.name === 'Fay');

    const created = await api('POST', '/api/duels', 'eve@example.com', { opponentId: fay.id, patternId: 'house-40' });
    expect(created.statusCode).toBe(201);
    const duelId = created.json().id;

    // Fay bowls first: 90.
    const fayGame = (await api('POST', `/api/duels/${duelId}/game`, 'fay@example.com', setup)).json().id;
    await bowl('fay@example.com', fayGame, Array(20).fill(NINE));
    // Eve hasn't bowled: she can see Fay has finished but not the score.
    let eveView = (await api('GET', '/api/duels', 'eve@example.com')).json().duels[0];
    expect(eveView).toMatchObject({
      opponent: 'Fay',
      iChallenged: true,
      them: { finished: true, score: null, gameId: null },
      result: null,
    });

    // Eve bowls 300 and wins.
    const eveGame = (await api('POST', `/api/duels/${duelId}/game`, 'eve@example.com', setup)).json().id;
    expect((await api('POST', `/api/duels/${duelId}/game`, 'eve@example.com', setup)).json().id).toBe(eveGame); // same game if asked again
    await bowl('eve@example.com', eveGame, Array(12).fill(STRIKE));
    eveView = (await api('GET', '/api/duels', 'eve@example.com')).json().duels[0];
    expect(eveView).toMatchObject({ status: 'complete', me: { score: 300 }, them: { score: 90 }, result: 'won' });
    // Now both have bowled, Fay's game can be watched.
    expect(eveView.them.gameId).toMatch(/^[0-9a-f-]{36}$/);
    const fayView = (await api('GET', '/api/duels', 'fay@example.com')).json().duels[0];
    expect(fayView).toMatchObject({ result: 'lost', iChallenged: false });
    // Done: no more games.
    expect((await api('POST', `/api/duels/${duelId}/game`, 'eve@example.com', setup)).statusCode).toBe(409);
  });

  it('the opponent can decline before bowling; strangers and self-challenges are refused', async () => {
    const players = (await api('GET', '/api/players', 'eve@example.com')).json().players;
    const fay = players.find((p: { name: string }) => p.name === 'Fay');
    const id = (await api('POST', '/api/duels', 'eve@example.com', { opponentId: fay.id, patternId: 'pba-cheetah' })).json().id;
    expect((await api('POST', `/api/duels/${id}/decline`, 'eve@example.com')).statusCode).toBe(409); // only the opponent
    expect((await api('POST', `/api/duels/${id}/decline`, 'fay@example.com')).statusCode).toBe(204);
    expect((await api('POST', `/api/duels/${id}/game`, 'fay@example.com', setup)).statusCode).toBe(409);
    expect((await api('POST', `/api/duels/${id}/game`, 'gus@example.com', setup)).statusCode).toBe(404);
    const me = (await api('GET', '/api/me', 'eve@example.com')).json().user;
    expect((await api('POST', '/api/duels', 'eve@example.com', { opponentId: me.id, patternId: 'house-40' })).statusCode).toBe(422);
  });
});
