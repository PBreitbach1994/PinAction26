import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ShotRecord } from '@pinaction/core';
import { createTestApp } from './helpers';
import { weekOf } from '../src/leagues';

let t: Awaited<ReturnType<typeof createTestApp>>;
let app: FastifyInstance;
beforeAll(async () => {
  t = await createTestApp();
  app = t.app;
});
afterAll(async () => t.close());

const api = (method: 'GET' | 'POST', url: string, user: string, body?: unknown) =>
  app.inject({ method, url, payload: body as object, headers: { 'x-test-user': user } });
const setup = { styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark' };
const STRIKE: ShotRecord = { standing: [], placements: [], gutter: false, track: [] };
const NINE: ShotRecord = { standing: [10], placements: [{ num: 10, x: 0.45, z: -19 }], gutter: false, track: [] };
const game300 = Array(12).fill(STRIKE);
const game90 = Array.from({ length: 20 }, () => NINE);
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function bowl(user: string, gameId: string, records: ShotRecord[]) {
  for (const [seq, record] of records.entries())
    expect((await api('POST', `/api/games/${gameId}/rolls`, user, { seq, record })).statusCode).toBe(200);
}

describe('leagues', () => {
  it('weeks run from the start date', () => {
    const start = new Date('2026-01-05T00:00:00Z');
    expect(weekOf({ start_date: start, weeks: 10 }, Date.parse('2026-01-04T12:00:00Z'))).toBe(0);
    expect(weekOf({ start_date: start, weeks: 10 }, Date.parse('2026-01-05T00:00:00Z'))).toBe(1);
    expect(weekOf({ start_date: start, weeks: 10 }, Date.parse('2026-01-12T00:00:01Z'))).toBe(2);
    expect(weekOf({ start_date: start, weeks: 2 }, Date.parse('2026-02-20T00:00:00Z'))).toBe(3);
  });

  it('a season: join, bowl your series each week, handicap and points decide the standings', async () => {
    // Started 8 days ago: we are in week 2. 1 game a week, 100% of 220.
    const id = (
      await api('POST', '/api/leagues', 'ace@example.com', {
        name: 'Tuesday Mixed',
        patternId: 'house-40',
        gamesPerWeek: 1,
        weeks: 4,
        startDate: day(-8),
        handicapBase: 220,
        handicapPct: 100,
      })
    ).json().id;
    expect((await api('POST', `/api/leagues/${id}/join`, 'bo@example.com')).statusCode).toBe(204);
    // Ace bowls 300, Bo bowls 90 this week (week 2).
    const ace = (await api('POST', `/api/leagues/${id}/game`, 'ace@example.com', setup)).json().id;
    await bowl('ace@example.com', ace, game300);
    // Only one game a week.
    expect((await api('POST', `/api/leagues/${id}/game`, 'ace@example.com', setup)).statusCode).toBe(409);
    const bo = (await api('POST', `/api/leagues/${id}/game`, 'bo@example.com', setup)).json().id;
    await bowl('bo@example.com', bo, game90);

    const league = (await api('GET', `/api/leagues/${id}`, 'bo@example.com')).json().league;
    expect(league.week).toBe(2);
    expect(league.myGamesThisWeek).toEqual([90]);
    // Week 1 nobody bowled; week 2 Ace wins the game and the series: 2 points.
    expect(league.standings[0]).toMatchObject({ name: 'Ace', points: 2, average: 300, highGame: 300 });
    expect(league.standings[1]).toMatchObject({ name: 'Bo', points: 0, average: 90, isYou: true });
    expect(league.thisWeek.pairs).toHaveLength(1);
    // This week's handicap uses games before this week; Bo has none anywhere, so 0.
    expect(league.myHandicap).toBe(0);
    const list = (await api('GET', '/api/leagues', 'bo@example.com')).json().leagues;
    expect(list.find((l: { id: string }) => l.id === id)).toMatchObject({ joined: true, members: 2, week: 2 });
  });

  it('refuses games before the start, after the end, and from non-members', async () => {
    const future = (
      await api('POST', '/api/leagues', 'ace@example.com', { name: 'Next Season', patternId: 'house-40', startDate: day(10) })
    ).json().id;
    expect((await api('POST', `/api/leagues/${future}/game`, 'ace@example.com', setup)).json().error).toMatch(/starts on/);
    expect((await api('POST', `/api/leagues/${future}/game`, 'stranger@example.com', setup)).statusCode).toBe(403);
    const past = (
      await api('POST', '/api/leagues', 'ace@example.com', { name: 'Old', patternId: 'house-40', weeks: 1, startDate: day(-30) })
    ).json().id;
    expect((await api('POST', `/api/leagues/${past}/game`, 'ace@example.com', setup)).json().error).toMatch(/finished/);
    expect((await api('POST', `/api/leagues/${past}/join`, 'bo@example.com')).statusCode).toBe(409);
    expect((await api('POST', '/api/leagues', 'ace@example.com', { name: '', patternId: 'house-40', startDate: day(0) })).statusCode).toBe(
      400,
    );
  });
});

describe('tournaments', () => {
  it('seeds by average, gives byes, advances winners and crowns a champion', async () => {
    // Give three bowlers averages: Cal 300, Dot 90, Eli none.
    for (const [user, records] of [
      ['cal@example.com', game300],
      ['dot@example.com', game90],
    ] as const) {
      const g = (
        await api('POST', '/api/games', user, { patternId: 'house-40', players: [{ name: 'Me', ...setup, bumpers: false, isMe: true }] })
      ).json().id;
      await bowl(user, g, records);
    }
    await api('GET', '/api/me', 'eli@example.com');
    const id = (await api('POST', '/api/tournaments', 'cal@example.com', { name: 'Holiday Open', patternId: 'house-40' })).json().id;
    await api('POST', `/api/tournaments/${id}/join`, 'dot@example.com');
    await api('POST', `/api/tournaments/${id}/join`, 'eli@example.com');
    expect((await api('POST', `/api/tournaments/${id}/start`, 'dot@example.com')).statusCode).toBe(403); // organiser only
    expect((await api('POST', `/api/tournaments/${id}/start`, 'cal@example.com')).statusCode).toBe(204);
    expect((await api('POST', `/api/tournaments/${id}/join`, 'late@example.com')).statusCode).toBe(409);

    let tt = (await api('GET', `/api/tournaments/${id}`, 'cal@example.com')).json().tournament;
    expect(tt.entrants.map((e: { name: string; seed: number }) => [e.name, e.seed])).toEqual([
      ['Cal', 1],
      ['Dot', 2],
      ['Eli', 3],
    ]);
    // 3 bowlers -> bracket of 4: Cal (seed 1) has a bye; Dot v Eli.
    expect(tt.rounds.map((r: { name: string }) => r.name)).toEqual(['Semifinals', 'Final']);
    const semi = tt.rounds[0].matches;
    expect(semi[0]).toMatchObject({ player1: 'Cal', player2: null, winner: 'Cal', bye: true });
    expect(tt.rounds[1].matches[0]).toMatchObject({ player1: 'Cal', player2: null });

    // Dot beats Eli.
    const m = semi[1];
    const dg = (await api('POST', `/api/tournaments/${id}/matches/${m.id}/game`, 'dot@example.com', setup)).json().id;
    await bowl('dot@example.com', dg, game300);
    const eg = (await api('POST', `/api/tournaments/${id}/matches/${m.id}/game`, 'eli@example.com', setup)).json().id;
    await bowl('eli@example.com', eg, game90);
    tt = (await api('GET', `/api/tournaments/${id}`, 'dot@example.com')).json().tournament;
    expect(tt.rounds[0].matches[1]).toMatchObject({ winner: 'Dot', score1: 300, score2: 90 });
    const final = tt.rounds[1].matches[0];
    expect(final).toMatchObject({ player1: 'Cal', player2: 'Dot' });

    // A tie in the final goes to the higher seed (Cal).
    for (const user of ['cal@example.com', 'dot@example.com']) {
      const g = (await api('POST', `/api/tournaments/${id}/matches/${final.id}/game`, user, setup)).json().id;
      await bowl(user, g, game300);
    }
    tt = (await api('GET', `/api/tournaments/${id}`, 'eli@example.com')).json().tournament;
    expect(tt).toMatchObject({ status: 'finished', champion: 'Cal' });
    expect((await api('POST', `/api/tournaments/${id}/matches/${final.id}/game`, 'cal@example.com', setup)).statusCode).toBe(409);
  });

  it('with handicap, a lower average can win with a lower score', async () => {
    // Fresh bowlers: Fay averages 300, Gus 90.
    for (const [user, records] of [
      ['fay@example.com', game300],
      ['gus@example.com', game90],
    ] as const) {
      const g = (
        await api('POST', '/api/games', user, { patternId: 'house-40', players: [{ name: 'Me', ...setup, bumpers: false, isMe: true }] })
      ).json().id;
      await bowl(user, g, records);
    }
    const id = (
      await api('POST', '/api/tournaments', 'fay@example.com', { name: 'Handicap Cup', patternId: 'house-40', handicap: true })
    ).json().id;
    await api('POST', `/api/tournaments/${id}/join`, 'gus@example.com');
    await api('POST', `/api/tournaments/${id}/start`, 'fay@example.com');
    const m = (await api('GET', `/api/tournaments/${id}`, 'fay@example.com')).json().tournament.rounds[0].matches[0];
    // Fay: X X then 9- for eight frames = 29 + 19 + 72 = 120. Gus: 90 + floor((220 - 90) * 0.9) = 90 + 117.
    const fay = (await api('POST', `/api/tournaments/${id}/matches/${m.id}/game`, 'fay@example.com', setup)).json().id;
    await bowl('fay@example.com', fay, [STRIKE, STRIKE, ...Array(16).fill(NINE)]);
    const gus = (await api('POST', `/api/tournaments/${id}/matches/${m.id}/game`, 'gus@example.com', setup)).json().id;
    await bowl('gus@example.com', gus, game90);
    const done = (await api('GET', `/api/tournaments/${id}`, 'fay@example.com')).json().tournament;
    expect(done.rounds[0].matches[0]).toMatchObject({ player1: 'Fay', score1: 120, player2: 'Gus', score2: 90, handicap2: 117 });
    expect(done.champion).toBe('Gus');
  });
});
