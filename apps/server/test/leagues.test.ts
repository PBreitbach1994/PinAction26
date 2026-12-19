import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ShotRecord } from '@pinaction/core';
import { CONFIG_ADMIN, createTestApp } from './helpers';
import { weekOf } from '../src/leagues';

let t: Awaited<ReturnType<typeof createTestApp>>;
let app: FastifyInstance;
const pool = () => t.pool;
beforeAll(async () => {
  t = await createTestApp();
  app = t.app;
});
afterAll(async () => t.close());

const api = (method: 'GET' | 'POST' | 'DELETE', url: string, user: string, body?: unknown) =>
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
    // Both signed up before the season started.
    await pool().query(`update league_members set joined_at = now() - interval '9 days' where league_id = $1`, [id]);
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
    expect(tt.rounds[0].matches[1].game1).toEqual(expect.any(String));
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

describe('running a league', () => {
  const mk = async (user: string, body: Record<string, unknown>) =>
    (await api('POST', '/api/leagues', user, { name: 'L', patternId: 'house-40', gamesPerWeek: 1, ...body })).json().id as string;

  it('someone joining mid-season starts next week, and weeks already bowled do not change', async () => {
    // Started 8 days ago: week 2. Ann and Ben were there from week 1.
    const id = await mk('ann@example.com', { startDate: day(-8), weeks: 4 });
    await api('POST', `/api/leagues/${id}/join`, 'ben@example.com');
    await pool().query(`update league_members set joined_at = now() - interval '8 days' where league_id = $1`, [id]);
    const before = (await api('GET', `/api/leagues/${id}`, 'ann@example.com')).json().league.history;
    expect(before.map((w: { week: number }) => w.week)).toEqual([2, 1]);

    await api('POST', `/api/leagues/${id}/join`, 'cat@example.com');
    const cat = (await api('GET', `/api/leagues/${id}`, 'cat@example.com')).json().league;
    expect(cat).toMatchObject({ isMember: true, inThisWeek: false });
    expect(cat.history).toEqual(before);
    const res = await api('POST', `/api/leagues/${id}/game`, 'cat@example.com', setup);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/first league night is week 3/);
  });

  it('leaving is only before the season; the organiser deletes instead; admins can delete too', async () => {
    const soon = await mk('ann@example.com', { startDate: day(3) });
    await api('POST', `/api/leagues/${soon}/join`, 'ben@example.com');
    expect((await api('GET', `/api/leagues/${soon}`, 'ben@example.com')).json().league.canLeave).toBe(true);
    expect((await api('POST', `/api/leagues/${soon}/leave`, 'ben@example.com')).statusCode).toBe(204);
    expect((await api('POST', `/api/leagues/${soon}/leave`, 'ann@example.com')).statusCode).toBe(409);

    const going = await mk('ann@example.com', { startDate: day(-1) });
    await api('POST', `/api/leagues/${going}/join`, 'ben@example.com');
    expect((await api('POST', `/api/leagues/${going}/leave`, 'ben@example.com')).json().error).toMatch(/season has started/);
    expect((await api('DELETE', `/api/leagues/${going}`, 'ben@example.com')).statusCode).toBe(403);
    expect((await api('DELETE', `/api/leagues/${going}`, CONFIG_ADMIN)).statusCode).toBe(204);
    expect((await api('GET', `/api/leagues/${going}`, 'ann@example.com')).statusCode).toBe(404);
    expect((await api('DELETE', `/api/leagues/${soon}`, 'ann@example.com')).statusCode).toBe(204);
  });

  it('at the end of the season it shows the champion and every week', async () => {
    const id = await mk('ann@example.com', { startDate: day(-1), weeks: 2 });
    await api('POST', `/api/leagues/${id}/join`, 'ben@example.com');
    const a = (await api('POST', `/api/leagues/${id}/game`, 'ann@example.com', setup)).json().id;
    await bowl('ann@example.com', a, game300);
    const b = (await api('POST', `/api/leagues/${id}/game`, 'ben@example.com', setup)).json().id;
    await bowl('ben@example.com', b, game90);
    // Move the season into the past (the games stay in week 1).
    await pool().query(`update leagues set start_date = current_date - 20 where id = $1`, [id]);
    await pool().query(`update league_members set joined_at = now() - interval '21 days' where league_id = $1`, [id]);
    const l = (await api('GET', `/api/leagues/${id}`, 'ben@example.com')).json().league;
    expect(l).toMatchObject({ finished: true, champion: 'Ann' });
    expect(l.history.map((w: { week: number }) => w.week)).toEqual([2, 1]);
    const p = l.history[1].pairs[0];
    expect({ [p.a]: p.pointsA, [p.b]: p.pointsB }).toEqual({ Ann: 2, Ben: 0 });
    // Each side's finished games, to watch.
    expect(p.gamesA.length + p.gamesB.length).toBeGreaterThan(0);
    for (const g of [...p.gamesA, ...p.gamesB]) expect(g).toMatchObject({ id: expect.any(String), score: expect.any(Number) });
  });
});

describe('running a tournament', () => {
  it('organiser awards a walkover for a stalled match; others cannot', async () => {
    const id = (await api('POST', '/api/tournaments', 'org@example.com', { name: 'Stall Cup', patternId: 'house-40' })).json().id;
    await api('POST', `/api/tournaments/${id}/join`, 'pat@example.com');
    await api('POST', `/api/tournaments/${id}/start`, 'org@example.com');
    const m = (await api('GET', `/api/tournaments/${id}`, 'pat@example.com')).json().tournament;
    expect(m.canManage).toBe(false);
    const match = m.rounds[0].matches[0];
    const url = `/api/tournaments/${id}/matches/${match.id}/walkover`;
    expect((await api('POST', url, 'pat@example.com', { winner: 1 })).statusCode).toBe(403);
    expect((await api('POST', url, 'org@example.com', { winner: 3 })).statusCode).toBe(400);
    expect((await api('POST', url, 'org@example.com', { winner: 2 })).statusCode).toBe(204);
    const t = (await api('GET', `/api/tournaments/${id}`, 'org@example.com')).json().tournament;
    expect(t).toMatchObject({ status: 'finished', champion: match.player2, canManage: true });
    expect((await api('POST', url, 'org@example.com', { winner: 1 })).statusCode).toBe(409);
  });

  it('bowlers can drop out during sign-up only; the organiser can delete', async () => {
    const id = (await api('POST', '/api/tournaments', 'org@example.com', { name: 'Drop Cup', patternId: 'house-40' })).json().id;
    await api('POST', `/api/tournaments/${id}/join`, 'pat@example.com');
    await api('POST', `/api/tournaments/${id}/join`, 'quin@example.com');
    expect((await api('POST', `/api/tournaments/${id}/leave`, 'quin@example.com')).statusCode).toBe(204);
    await api('POST', `/api/tournaments/${id}/start`, 'org@example.com');
    expect((await api('POST', `/api/tournaments/${id}/leave`, 'pat@example.com')).statusCode).toBe(409);
    expect((await api('DELETE', `/api/tournaments/${id}`, 'pat@example.com')).statusCode).toBe(403);
    expect((await api('DELETE', `/api/tournaments/${id}`, 'org@example.com')).statusCode).toBe(204);
    expect((await api('GET', `/api/tournaments/${id}`, 'org@example.com')).statusCode).toBe(404);
  });
});

describe('online to-do', () => {
  it('counts duels, league nights and tournament matches waiting for me', async () => {
    const me = 'todo@example.com';
    await api('GET', '/api/me', me);
    expect((await api('GET', '/api/online/todo', me)).json().todo).toEqual({ duels: 0, leagues: 0, tournaments: 0, total: 0 });
    const l = (await api('POST', '/api/leagues', me, { name: 'T', patternId: 'house-40', gamesPerWeek: 1, startDate: day(0) })).json().id;
    const t = (await api('POST', '/api/tournaments', me, { name: 'T', patternId: 'house-40' })).json().id;
    await api('POST', `/api/tournaments/${t}/join`, 'opp@example.com');
    await api('POST', `/api/tournaments/${t}/start`, me);
    const opp = (await api('GET', '/api/me', 'opp@example.com')).json().user.id;
    await api('POST', '/api/duels', me, { opponentId: opp, patternId: 'house-40' });
    expect((await api('GET', '/api/online/todo', me)).json().todo).toEqual({ duels: 1, leagues: 1, tournaments: 1, total: 3 });
    // Bowl the league night: it drops off.
    const g = (await api('POST', `/api/leagues/${l}/game`, me, setup)).json().id;
    await bowl(me, g, game90);
    expect((await api('GET', '/api/online/todo', me)).json().todo).toMatchObject({ leagues: 0, total: 2 });
  });

  it('stepladder: everyone qualifies with one game, the top five bowl the ladder, and the organiser can close qualifying', async () => {
    // k strikes, then nine-and-a-miss frames: more strikes, higher score.
    const game = (k: number) => [...Array(k).fill(STRIKE), ...Array.from({ length: 2 * (10 - k) }, () => NINE)];
    const users = ['sla', 'slb', 'slc', 'sld', 'sle', 'slf'].map((u) => `${u}@example.com`);
    const id = (await api('POST', '/api/tournaments', users[0], { name: 'TV Finals', patternId: 'house-40', format: 'stepladder' })).json()
      .id;
    for (const u of users.slice(1)) expect((await api('POST', `/api/tournaments/${id}/join`, u)).statusCode).toBe(204);
    expect((await api('POST', `/api/tournaments/${id}/start`, users[0])).statusCode).toBe(204);
    let tt = (await api('GET', `/api/tournaments/${id}`, users[5])).json().tournament;
    expect(tt).toMatchObject({ format: 'stepladder', qualifyingOpen: true, rounds: [] });
    expect(tt.qualifying).toHaveLength(6);
    expect(tt.myQualifier).toMatchObject({ started: false });
    const nameOf = new Map<string, string>();
    for (const [i, u] of users.entries()) {
      const me = (await api('GET', '/api/me', u)).json().user;
      nameOf.set(u, me.displayName);
      void i;
    }

    // Five bowl their qualifier (sla best ... sle worst); slf doesn't.
    for (const [i, u] of users.slice(0, 5).entries()) {
      const mine = (await api('GET', `/api/tournaments/${id}`, u)).json().tournament.myQualifier;
      const g = (await api('POST', `/api/tournaments/${id}/matches/${mine.matchId}/game`, u, setup)).json().id;
      await bowl(u, g, game(5 - i));
    }
    tt = (await api('GET', `/api/tournaments/${id}`, users[5])).json().tournament;
    expect(tt.qualifyingOpen).toBe(true);
    expect(tt.qualifying.slice(0, 5).map((q: { name: string }) => q.name)).toEqual(users.slice(0, 5).map((u) => nameOf.get(u)));
    expect(tt.qualifying[5]).toMatchObject({ pending: true, total: null });
    expect((await api('GET', '/api/online/todo', users[5])).json().todo.tournaments).toBe(1);

    // Only the organiser closes qualifying; slf is out.
    expect((await api('POST', `/api/tournaments/${id}/close-qualifying`, users[1])).statusCode).toBe(403);
    expect((await api('POST', `/api/tournaments/${id}/close-qualifying`, users[0])).statusCode).toBe(204);
    expect((await api('POST', `/api/tournaments/${id}/close-qualifying`, users[0])).statusCode).toBe(409);
    tt = (await api('GET', `/api/tournaments/${id}`, users[5])).json().tournament;
    expect(tt.qualifyingOpen).toBe(false);
    expect(tt.finalists).toBe(5);
    expect(tt.qualifying[5]).toMatchObject({ pending: false });
    expect((await api('GET', '/api/online/todo', users[5])).json().todo.tournaments).toBe(0);
    expect(tt.rounds.map((r: { name: string }) => r.name)).toEqual(['Match 1', 'Match 2', 'Match 3', 'Title match']);
    const n = (i: number) => nameOf.get(users[i]);
    expect(tt.rounds[0].matches[0]).toMatchObject({ player1: n(4), player2: n(3) });
    expect(tt.rounds[3].matches[0]).toMatchObject({ player1: null, player2: n(0) });

    // Match 1: the 5th qualifier upsets the 4th and climbs.
    const m1 = tt.rounds[0].matches[0];
    for (const [u, rec] of [
      [users[4], game300],
      [users[3], game90],
    ] as const) {
      const g = (await api('POST', `/api/tournaments/${id}/matches/${m1.id}/game`, u, setup)).json().id;
      await bowl(u, g, rec);
    }
    tt = (await api('GET', `/api/tournaments/${id}`, users[0])).json().tournament;
    expect(tt.rounds[1].matches[0]).toMatchObject({ player1: n(4), player2: n(2) });
    // The rest by walkover, all the way to the title.
    for (const r of [1, 2, 3]) {
      const m = (await api('GET', `/api/tournaments/${id}`, users[0])).json().tournament.rounds[r].matches[0];
      expect((await api('POST', `/api/tournaments/${id}/matches/${m.id}/walkover`, users[0], { winner: 1 })).statusCode).toBe(204);
    }
    tt = (await api('GET', `/api/tournaments/${id}`, users[0])).json().tournament;
    expect(tt).toMatchObject({ status: 'finished', champion: n(4) });
  });

  it('team leagues: teams of two, team scores are the sum of their bowlers, standings by team', async () => {
    const [a, b, c, d, e] = ['tla', 'tlb', 'tlc', 'tld', 'tle'].map((u) => `${u}@example.com`);
    const base = { patternId: 'house-40', gamesPerWeek: 1, weeks: 4, startDate: day(0), handicapBase: 220, handicapPct: 0 };
    expect((await api('POST', '/api/leagues', a, { ...base, name: 'No Team', teamSize: 2 })).statusCode).toBe(400);
    const id = (await api('POST', '/api/leagues', a, { ...base, name: 'Team Night', teamSize: 2, teamName: 'Strikers' })).json().id;
    let l = (await api('GET', `/api/leagues/${id}`, b)).json().league;
    expect(l).toMatchObject({ teamSize: 2, teams: [{ name: 'Strikers', members: [expect.any(String)], full: false }] });
    const strikers = l.teams[0].id;

    expect((await api('POST', `/api/leagues/${id}/join`, b, {})).statusCode).toBe(422); // must pick a team
    expect((await api('POST', `/api/leagues/${id}/join`, b, { teamId: strikers })).statusCode).toBe(204);
    expect((await api('POST', `/api/leagues/${id}/join`, c, { teamName: 'strikers' })).statusCode).toBe(409); // name taken
    expect((await api('POST', `/api/leagues/${id}/join`, c, { teamName: 'Spares' })).statusCode).toBe(204);
    expect((await api('POST', `/api/leagues/${id}/join`, e, { teamId: strikers })).statusCode).toBe(409); // full
    const spares = (await api('GET', `/api/leagues/${id}`, c)).json().league.teams.find((t: { name: string }) => t.name === 'Spares').id;
    expect((await api('POST', `/api/leagues/${id}/join`, d, { teamId: spares })).statusCode).toBe(204);

    // Week 1: Strikers 300 + 90, Spares 90 + (Dee hasn't bowled yet).
    for (const [u, rec] of [
      [a, game300],
      [b, game90],
      [c, game90],
    ] as const) {
      const g = (await api('POST', `/api/leagues/${id}/game`, u, setup)).json().id;
      await bowl(u, g, rec);
    }
    l = (await api('GET', `/api/leagues/${id}`, a)).json().league;
    const pair = l.thisWeek.pairs[0];
    const pts = { [pair.a]: pair.pointsA, [pair.b]: pair.pointsB };
    // The Spares' game isn't complete, so it loses for now (the game point and the series).
    expect(pts).toEqual({ Strikers: 2, Spares: 0 });
    expect([...pair.gamesA, ...pair.gamesB].map((g: { bowler: string }) => g.bowler)).toHaveLength(3);
    expect(l.teams[0]).toMatchObject({ name: 'Strikers', points: 2, pinsWithHandicap: 390, isYours: true });

    const g = (await api('POST', `/api/leagues/${id}/game`, d, setup)).json().id;
    await bowl(d, g, game300);
    l = (await api('GET', `/api/leagues/${id}`, a)).json().league;
    // Spares 90 + 300 = 390: a tie, points shared.
    expect(l.teams.map((t: { name: string; points: number }) => [t.name, t.points]).sort()).toEqual([
      ['Spares', 1],
      ['Strikers', 1],
    ]);
  });
});
