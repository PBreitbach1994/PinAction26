import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PlayerSetup, ShotRecord, ThrowParams } from '@pinaction/core';
import { inlineReplayer } from '../src/replayer';
import { createTestApp } from './helpers';

let t: Awaited<ReturnType<typeof createTestApp>>;
let app: FastifyInstance;
beforeAll(async () => {
  t = await createTestApp();
  app = t.app;
});
afterAll(async () => t.close());

const ME = 'thrower@example.com';
const api = (method: 'GET' | 'POST', url: string, body?: unknown) =>
  app.inject({ method, url, payload: body as object, headers: { 'x-test-user': ME } });
const player: PlayerSetup & { isMe: boolean } = {
  name: 'Me',
  styleId: 'tweener',
  hand: 'right',
  ballId: 'hybrid-benchmark',
  bumpers: false,
  isMe: true,
};
const THROW: ThrowParams = {
  hand: 'right',
  ballId: 'hybrid-benchmark',
  laydownBoard: 14,
  targetBoard: 9,
  speedMph: 17.5,
  revRpm: 360,
  axisRotationDeg: 45,
  axisTiltDeg: 14,
  launchErrorDeg: 0,
};
const STRIKE: ShotRecord = { standing: [], placements: [], gutter: false, track: [] };
const newGame = async (lane: number) =>
  (await api('POST', '/api/games', { patternId: 'house-40', lane, players: [player] })).json().id as string;
const truth = (lane: number, records: ShotRecord[], thrown: ThrowParams) =>
  inlineReplayer().replay({ setups: [player], patternId: 'house-40', records, lane, throw: thrown });

describe('the server replays every throw', () => {
  it('keeps the lane, agrees with an honest device, and says so', async () => {
    const id = await newGame(15);
    expect((await api('GET', `/api/games/${id}`)).json().game.lane).toBe(15);
    const real = await truth(15, [], THROW);
    const res = (await api('POST', `/api/games/${id}/rolls`, { seq: 0, record: real, throw: THROW })).json();
    expect(res).toMatchObject({ duplicate: false, verified: true, corrected: false, record: real });
  });

  it("keeps its own result when the device's differs, and a retry of the same throw is a harmless duplicate", async () => {
    const id = await newGame(3);
    const wide = { ...THROW, targetBoard: 3 };
    const real = await truth(3, [], wide);
    expect(real.standing.length).toBeGreaterThan(0);
    const res = (await api('POST', `/api/games/${id}/rolls`, { seq: 0, record: STRIKE, throw: wide })).json();
    expect(res).toMatchObject({ verified: true, corrected: true, record: real });
    // The device retries (it never saw the answer): same throw, same claim.
    const again = (await api('POST', `/api/games/${id}/rolls`, { seq: 0, record: STRIKE, throw: wide })).json();
    expect(again).toMatchObject({ duplicate: true, record: real });
    const saved = (await api('GET', `/api/games/${id}`)).json().game;
    expect(saved.rolls[0]).toEqual(real);
    // The next ball is replayed from the server's pins, not the device's strike.
    const second = await truth(3, [real], THROW);
    const res2 = (await api('POST', `/api/games/${id}/rolls`, { seq: 1, record: second, throw: THROW })).json();
    expect(res2).toMatchObject({ verified: true, corrected: false });
    const { rows } = await t.pool.query(`select verified, device_record from rolls where game_id = $1 order by seq`, [id]);
    expect(rows.map((r) => r.verified)).toEqual([true, true]);
    expect(rows[0].device_record).toEqual(STRIKE);
    expect(rows[1].device_record).toBeNull();
  });

  it('refuses throws the bowler could not make', async () => {
    const id = await newGame(0);
    for (const [bad, why] of [
      [{ ...THROW, revRpm: 900 }, /900 rpm/],
      [{ ...THROW, hand: 'left' }, /wrong hand/],
      [{ ...THROW, axisTiltDeg: 30 }, /tilt/],
    ] as const) {
      const res = await api('POST', `/api/games/${id}/rolls`, { seq: 0, record: STRIKE, throw: bad });
      expect(res.statusCode).toBe(422);
      expect(res.json().error).toMatch(why);
    }
  });

  it('a result without the throw (older app versions) is checked by the rules only, and marked unverified', async () => {
    const id = await newGame(0);
    const res = (await api('POST', `/api/games/${id}/rolls`, { seq: 0, record: STRIKE })).json();
    expect(res).toMatchObject({ verified: false, corrected: false, record: STRIKE });
  });
});

describe('career games', () => {
  const CAREER = 'pro@example.com';
  const as = (method: 'GET' | 'POST', url: string, body?: unknown) =>
    app.inject({ method, url, payload: body as object, headers: { 'x-test-user': CAREER } });

  it('are on their own lane, and only balls from the arsenal (as drilled and surfaced) can be thrown', async () => {
    await as('POST', '/api/career', { styleId: 'tweener', hand: 'right' });
    await as('POST', '/api/career/entry', { eventId: 'league-night' });
    const id = (await as('POST', '/api/career/entry/game')).json().id;
    const game = (await as('GET', `/api/games/${id}`)).json().game;
    expect(game.lane).toBeGreaterThanOrEqual(1);
    expect(game.lane).toBeLessThanOrEqual(24);

    const owned = (await as('GET', '/api/career')).json().career.arsenal as { ballId: string; layout: unknown; grit: number }[];
    const mine = owned.find((b) => b.ballId === 'hybrid-benchmark')!;
    const base = { ...THROW, revRpm: 350, speedMph: 17 };
    // A ball the bowler doesn't own.
    let res = await as('POST', `/api/games/${id}/rolls`, { seq: 0, record: STRIKE, throw: { ...base, ballId: 'storm-ion-max' } });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/not in your arsenal/);
    // Their ball, but claiming a different surface.
    res = await as('POST', `/api/games/${id}/rolls`, {
      seq: 0,
      record: STRIKE,
      throw: { ...base, equipment: { layout: mine.layout, grit: 500 } },
    });
    expect(res.statusCode).toBe(422);
    // Exactly as owned: accepted and replayed on the game's lane.
    const ok = { ...base, equipment: { layout: mine.layout, grit: mine.grit } } as ThrowParams;
    res = await as('POST', `/api/games/${id}/rolls`, { seq: 0, record: STRIKE, throw: ok });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().record).toEqual(
      await inlineReplayer().replay({
        setups: [{ ...player, name: game.players[0].name }],
        patternId: game.patternId,
        records: [],
        lane: game.lane,
        pair: game.pair,
        prep: game.prep,
        throw: ok,
      }),
    );
  });
});

describe("a bowler's own release", () => {
  it('is stored with the game, and throws must match it', async () => {
    const release = { speedMph: 17.2, revRpm: 405, axisTiltDeg: 18, axisRotationDeg: 60 };
    const id = (await api('POST', '/api/games', { patternId: 'house-40', lane: 0, players: [{ ...player, release }] })).json().id;
    expect((await api('GET', `/api/games/${id}`)).json().game.players[0].release).toEqual(release);
    const mine: ThrowParams = { ...THROW, speedMph: 17.2, revRpm: 405, axisTiltDeg: 18, axisRotationDeg: 60 };
    let res = await api('POST', `/api/games/${id}/rolls`, { seq: 0, record: STRIKE, throw: { ...mine, axisRotationDeg: 45 } });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/rotation/);
    res = await api('POST', `/api/games/${id}/rolls`, { seq: 0, record: STRIKE, throw: mine });
    expect(res.statusCode, res.body).toBe(200);
    // Out-of-human-range numbers are refused when the game is created.
    const bad = await api('POST', '/api/games', {
      patternId: 'house-40',
      lane: 0,
      players: [{ ...player, release: { ...release, revRpm: 2000 } }],
    });
    expect(bad.statusCode).toBe(400);
  });
});

describe('career with your own release', () => {
  const PRO = 'realnumbers@example.com';
  const as = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) =>
    app.inject({ method, url, payload: body as object, headers: { 'x-test-user': PRO } });
  const release = { speedMph: 17.2, revRpm: 405, axisTiltDeg: 18, axisRotationDeg: 60 };

  it('is saved on the career, used for event games, and locked while one is in progress', async () => {
    await as('POST', '/api/career', { styleId: 'tweener', hand: 'right' });
    let res = await as('PUT', '/api/career/release', { release });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().career.state.release).toEqual(release);
    expect(res.json().career.bowler).toMatchObject({ revRate: 405, axisTilt: 18 });
    expect((await as('PUT', '/api/career/release', { release: { ...release, revRpm: 5000 } })).statusCode).toBe(400);

    await as('POST', '/api/career/entry', { eventId: 'league-night' });
    const id = (await as('POST', '/api/career/entry/game')).json().id;
    const game = (await as('GET', `/api/games/${id}`)).json().game;
    expect(game.players[0].release).toEqual(release);
    // Can't change it mid-game.
    expect((await as('PUT', '/api/career/release', { release: null })).statusCode).toBe(409);
    // Throws with the release are accepted (with an owned ball).
    const owned = (await as('GET', '/api/career')).json().career.arsenal as { ballId: string; layout: unknown; grit: number }[];
    const ball = owned.find((b) => b.ballId === 'hybrid-benchmark')!;
    const mine = {
      ...THROW,
      speedMph: 17.2,
      revRpm: 405,
      axisTiltDeg: 18,
      axisRotationDeg: 60,
      equipment: { layout: ball.layout, grit: ball.grit },
    };
    res = await as('POST', `/api/games/${id}/rolls`, { seq: 0, record: STRIKE, throw: mine });
    expect(res.statusCode, res.body).toBe(200);
    res = await as('POST', `/api/games/${id}/rolls`, { seq: 1, record: STRIKE, throw: { ...mine, axisRotationDeg: 45 } });
    expect(res.statusCode).toBe(422);
  });
});

describe('ball wear', () => {
  const WEARER = 'wear@example.com';
  const as = (method: 'GET' | 'POST', url: string, body?: unknown) =>
    app.inject({ method, url, payload: body as object, headers: { 'x-test-user': WEARER } });

  it('each game wears the balls thrown; de-oil and resurface restore them; throws must match', async () => {
    await as('POST', '/api/career', { styleId: 'tweener', hand: 'right' });
    await as('POST', '/api/career/entry', { eventId: 'league-night' });
    const id = (await as('POST', '/api/career/entry/game')).json().id;
    let owned = (await as('GET', '/api/career')).json().career.arsenal as {
      id: string;
      ballId: string;
      layout: unknown;
      grit: number;
      wornGrit: number;
      soak: number;
      gamesOnCover: number;
    }[];
    let ball = owned.find((b) => b.ballId === 'hybrid-benchmark')!;
    expect(ball).toMatchObject({ gamesOnCover: 0, soak: 0 });
    const mine = { ...THROW, revRpm: 350, speedMph: 17, equipment: { layout: ball.layout, grit: ball.wornGrit, soak: ball.soak } };
    // Claiming a more soaked (or otherwise different) ball than it is: refused.
    const bad = await as('POST', `/api/games/${id}/rolls`, {
      seq: 0,
      record: STRIKE,
      throw: { ...mine, equipment: { ...mine.equipment, soak: 0.5 } },
    });
    expect(bad.statusCode).toBe(422);
    // Bowl the game out (the server's replay decides the pins).
    for (let seq = 0; seq < 21; seq++) {
      const res = await as('POST', `/api/games/${id}/rolls`, { seq, record: STRIKE, throw: mine });
      expect(res.statusCode, res.body).toBe(200);
      if (res.json().complete) break;
    }
    owned = (await as('GET', '/api/career')).json().career.arsenal;
    ball = owned.find((b) => b.ballId === 'hybrid-benchmark')!;
    expect(ball.gamesOnCover).toBe(1);
    expect(ball.soak).toBeGreaterThan(0);
    expect(owned.find((b) => b.ballId === 'house-plastic')!.gamesOnCover).toBe(0); // not thrown
    const before = (await as('GET', '/api/career')).json().career.state.money;
    let c = (await as('POST', `/api/career/balls/${ball.id}/deoil`)).json().career;
    expect(c.state.money).toBe(before - 10);
    expect(c.arsenal.find((b: { id: string }) => b.id === ball.id).soak).toBeLessThan(ball.soak);
    c = (await as('POST', `/api/career/balls/${ball.id}/resurface`, { grit: 1000 })).json().career;
    expect(c.arsenal.find((b: { id: string }) => b.id === ball.id)).toMatchObject({ gamesOnCover: 0, grit: 1000, wornGrit: 1000 });
  });
});

describe('lane pairs', () => {
  it('a pair game alternates lanes each frame, and the server replays each ball on its lane', async () => {
    expect((await api('POST', '/api/games', { patternId: 'house-40', lane: 16, pair: true, players: [player] })).statusCode).toBe(400);
    const id = (await api('POST', '/api/games', { patternId: 'house-40', lane: 15, pair: true, players: [player] })).json().id;
    expect((await api('GET', `/api/games/${id}`)).json().game).toMatchObject({ lane: 15, pair: true });
    const records: ShotRecord[] = [];
    for (let seq = 0; seq < 6; seq++) {
      const thrown = { ...THROW, targetBoard: 8 + (seq % 3) };
      const expected = await inlineReplayer().replay({
        setups: [player],
        patternId: 'house-40',
        records,
        lane: 15,
        pair: true,
        throw: thrown,
      });
      const res = (await api('POST', `/api/games/${id}/rolls`, { seq, record: expected, throw: thrown })).json();
      expect(res).toMatchObject({ verified: true, corrected: false });
      records.push(res.record);
    }
    // Frame 2 is on lane 16: replaying without the pair (all on lane 15) would differ somewhere.
    const single: ShotRecord[] = [];
    let differs = false;
    for (let seq = 0; seq < 6; seq++) {
      const r = await inlineReplayer().replay({
        setups: [player],
        patternId: 'house-40',
        records: single,
        lane: 15,
        throw: { ...THROW, targetBoard: 8 + (seq % 3) },
      });
      if (JSON.stringify(r) !== JSON.stringify(records[seq])) differs = true;
      single.push(r);
    }
    expect(differs).toBe(true);
  });
});

describe('replays', () => {
  it('any signed-in player can fetch a game with every ball and its throw', async () => {
    const id = await newGame(7);
    const real = await truth(7, [], THROW);
    await api('POST', `/api/games/${id}/rolls`, { seq: 0, record: real, throw: THROW });
    const other = await app.inject({
      method: 'GET',
      url: `/api/games/${id}/replay`,
      headers: { 'x-test-user': 'someone-else@example.com' },
    });
    expect(other.statusCode).toBe(200);
    const r = other.json().replay;
    expect(r).toMatchObject({ lane: 7, pair: false, patternId: 'house-40' });
    expect(r.balls).toEqual([{ seq: 0, seat: 0, record: real, throw: THROW, analysis: null }]);
    expect(r.players[0]).toMatchObject({ name: 'Me', styleId: 'tweener' });
    expect((await app.inject({ method: 'GET', url: `/api/games/${id}/replay` })).statusCode).toBe(401);
  });
});
