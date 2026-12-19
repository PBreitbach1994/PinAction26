import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type WebSocket from 'ws';
import { DEFAULT_LOOK, type PlayerSetup, type ShotRecord, type ThrowParams } from '@pinaction/core';
import { inlineReplayer, type Replayer } from '../src/replayer';
import { createTestApp } from './helpers';

/**
 * These tests are about the room (turns, rejoining, forfeits), so the
 * server's physics is replaced by "every ball is a strike", which lets them
 * script the game. One test switches the real replay on.
 */
let physics = false;
const replayer: Replayer = {
  replay: (job) => (physics ? inlineReplayer().replay(job) : Promise.resolve(STRIKE)),
  close: async () => {},
};
let t: Awaited<ReturnType<typeof createTestApp>>;
let app: FastifyInstance;
beforeAll(async () => {
  t = await createTestApp(true, false, { liveForfeitAfterMs: 150, replayer });
  app = t.app;
});
const open: WebSocket[] = [];
// Close every test connection, or the server can't shut down.
afterEach(() => {
  for (const ws of open.splice(0)) ws.terminate();
});
afterAll(async () => t.close());

/** A connected bowler: sends messages and waits for ones matching a test. */
async function connect(user: string) {
  const inbox: { t: string; [k: string]: unknown }[] = [];
  const waiters: { test: (m: (typeof inbox)[number]) => boolean; resolve: (m: (typeof inbox)[number]) => void }[] = [];
  // Listen from the first byte (onInit), so no early message is missed.
  const ws: WebSocket = await app.injectWS(
    '/api/live',
    { headers: { 'x-test-user': user } },
    {
      onInit: (sock: WebSocket) =>
        sock.on('message', (d) => {
          const m = JSON.parse(String(d));
          // A waiting test takes the message; otherwise it goes in the inbox.
          // (Each message is consumed exactly once.)
          const w = waiters.find((x) => x.test(m));
          if (w) {
            waiters.splice(waiters.indexOf(w), 1);
            w.resolve(m);
          } else inbox.push(m);
        }),
    },
  );
  open.push(ws);
  return {
    ws,
    inbox,
    send: (m: unknown) => ws.send(JSON.stringify(m)),
    /** Next message (already received or coming) that matches. */
    next(test: (m: (typeof inbox)[number]) => boolean, timeout = 3000) {
      const idx = inbox.findIndex(test);
      if (idx >= 0) return Promise.resolve(inbox.splice(idx, 1)[0]);
      return new Promise<(typeof inbox)[number]>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timed out waiting (inbox: ${JSON.stringify(inbox.map((m) => m.t))})`)), timeout);
        waiters.push({ test, resolve: (m) => (clearTimeout(timer), resolve(m)) });
      });
    },
    clear: () => inbox.splice(0),
  };
}
type Client = Awaited<ReturnType<typeof connect>>;

const setup = { styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark' };
const throwParams = {
  hand: 'right',
  ballId: 'hybrid-benchmark',
  laydownBoard: 14,
  targetBoard: 10,
  speedMph: 17,
  revRpm: 350,
  axisRotationDeg: 45,
  axisTiltDeg: 14,
  launchErrorDeg: 0,
};
const STRIKE: ShotRecord = { standing: [], placements: [], gutter: false, track: [] };
const room = (c: Client) =>
  c.next((m) => m.t === 'room') as unknown as Promise<{
    room: {
      code: string;
      status: string;
      current: number | null;
      seq: number;
      gameId: string;
      seats: { name: string; isYou: boolean; connected: boolean }[];
    };
  }>;
const shot = (seq: number, record: ShotRecord = STRIKE) => ({
  t: 'shot',
  seq,
  throw: throwParams,
  record,
  analysis: { boardAtPins: 17.5 },
});

describe('live rooms', () => {
  it('refuses people who are not signed in', async () => {
    let first: string | null = null;
    const ws: WebSocket = await app.injectWS(
      '/api/live',
      {},
      { onInit: (sock: WebSocket) => sock.once('message', (d) => (first = String(d))) },
    );
    await new Promise((r) => setTimeout(r, 100));
    expect(JSON.parse(first!)).toMatchObject({ t: 'error', message: 'Not signed in' });
    ws.terminate();
  });

  it('two bowlers create, join, take turns, and the game is saved for both', async () => {
    const ann = await connect('ann@example.com');
    ann.send({ t: 'create', patternId: 'house-40', lane: 3, setup });
    const { room: r1 } = await room(ann);
    expect(r1.seats).toHaveLength(1);
    // Can't start alone.
    ann.send({ t: 'start' });
    expect((await ann.next((m) => m.t === 'error')).message).toMatch(/one more/);

    const bob = await connect('bob@example.com');
    bob.send({ t: 'join', code: r1.code.toLowerCase(), setup });
    const { room: r2 } = await room(bob);
    expect(r2.seats.map((s) => s.isYou)).toEqual([false, true]);
    // Only the host starts.
    bob.send({ t: 'start' });
    expect((await bob.next((m) => m.t === 'error')).message).toMatch(/host/);
    ann.clear();
    bob.clear();
    ann.send({ t: 'start' });
    const started = await room(bob);
    expect(started.room).toMatchObject({ status: 'playing', current: 0, seq: 0 });

    // Bob can't bowl out of turn; Ann can't skip ahead.
    bob.send(shot(0));
    expect((await bob.next((m) => m.t === 'error')).message).toMatch(/your turn/);
    ann.send(shot(3));
    expect((await ann.next((m) => m.t === 'error')).message).toMatch(/Expected ball 0/);

    // Ann strikes: both see the shot, and it's Bob's turn.
    ann.send(shot(0));
    const seen = await bob.next((m) => m.t === 'shot');
    expect(seen.shot).toMatchObject({ seq: 0, seat: 0, record: STRIKE });
    const after = await bob.next((m) => m.t === 'room' && (m.room as { seq: number }).seq === 1);
    expect((after.room as { current: number }).current).toBe(1);

    // A throw the bowler's style can't produce is refused.
    bob.send({ ...shot(1), throw: { ...throwParams, revRpm: 900 } });
    expect((await bob.next((m) => m.t === 'error')).message).toMatch(/Throw refused: 900 rpm/);

    // Bowl the rest: strikes all round (12 each). Ask the server whose turn it
    // is each time: in the 10th frame a striker throws three in a row.
    let current = 1;
    for (let seq = 1; seq < 24; seq++) {
      const who = current === 0 ? ann : bob;
      who.send(shot(seq));
      const snap = await who.next((m) => m.t === 'room' && (m.room as { seq: number }).seq === seq + 1);
      current = (snap.room as { current: number | null }).current ?? -1;
    }
    await ann.next((m) => m.t === 'room' && (m.room as { status: string }).status === 'over');

    // Saved for both, with each bowler's own slot as "me".
    for (const user of ['ann@example.com', 'bob@example.com']) {
      const games = (await app.inject({ method: 'GET', url: '/api/games', headers: { 'x-test-user': user } })).json().games;
      const g = games[0];
      expect(g.status).toBe('complete');
      expect(g.players.map((p: { score: number }) => p.score)).toEqual([300, 300]);
      expect(g.players.filter((p: { isMe: boolean }) => p.isMe)).toHaveLength(1);
      const stats = (await app.inject({ method: 'GET', url: '/api/me/stats', headers: { 'x-test-user': user } })).json().stats;
      expect(stats.highGame).toBe(300);
    }
    ann.ws.terminate();
    bob.ws.terminate();
  });

  it('a bowler who drops out can rejoin and catch up; if they stay away their turn is forfeited', async () => {
    const cy = await connect('cy@example.com');
    cy.send({ t: 'create', patternId: 'house-40', lane: 0, setup });
    const code = (await room(cy)).room.code;
    let dee = await connect('dee@example.com');
    dee.send({ t: 'join', code, setup });
    await room(dee);
    cy.send({ t: 'start' });
    await cy.next((m) => m.t === 'room' && (m.room as { status: string }).status === 'playing');
    cy.send(shot(0)); // strike, Dee's turn
    await cy.next((m) => m.t === 'shot');

    // Dee drops out and comes back: she gets the history.
    dee.ws.terminate();
    await new Promise((r) => setTimeout(r, 30));
    dee = await connect('dee@example.com');
    dee.send({ t: 'join', code, setup });
    const history = await dee.next((m) => m.t === 'history');
    expect((history.shots as unknown[]).length).toBe(1);

    // Dee leaves for good: after the timeout her balls count as misses and play passes to Cy.
    dee.ws.terminate();
    const forfeit = await cy.next((m) => m.t === 'shot' && (m.shot as { forfeit?: boolean }).forfeit === true, 3000);
    expect((forfeit.shot as { record: ShotRecord }).record.standing).toHaveLength(10);
    await cy.next((m) => m.t === 'room' && (m.room as { current: number }).current === 0, 3000);
    cy.ws.terminate();
  });

  it("with the throw, the server replays the ball and everyone (the thrower too) sees the server's pins", async () => {
    const ann = await connect('ann2@example.com');
    ann.send({ t: 'create', patternId: 'house-40', lane: 3, setup });
    const { room: r1 } = await room(ann);
    const bob = await connect('bob2@example.com');
    bob.send({ t: 'join', code: r1.code, setup });
    await room(bob);
    ann.send({ t: 'start' });
    await bob.next((m) => m.t === 'room' && (m.room as { status: string }).status === 'playing');

    // Ann's device claims a strike from a throw aimed at board 3: far from the pocket.
    const wide = { ...throwParams, targetBoard: 3 };
    const players = [
      { name: 'Ann2', ...setup, bumpers: false },
      { name: 'Bob2', ...setup, bumpers: false },
    ] as PlayerSetup[];
    physics = true;
    const truth = await inlineReplayer().replay({
      setups: players,
      patternId: 'house-40',
      records: [],
      lane: 3,
      throw: wide as ThrowParams,
    });
    expect(truth.standing.length).toBeGreaterThan(0);

    ann.send({ ...shot(0, STRIKE), throw: wide });
    const toAnn = await ann.next((m) => m.t === 'shot');
    const toBob = await bob.next((m) => m.t === 'shot');
    expect(toAnn).toEqual(toBob);
    expect(toBob.shot).toMatchObject({ seq: 0, corrected: true });
    expect((toBob.shot as { record: ShotRecord }).record.standing).toEqual(truth.standing);
    physics = false;
  });

  it('a full room and an unknown code are refused', async () => {
    const host = await connect('h0@example.com');
    host.send({ t: 'create', patternId: 'house-40', lane: 0, setup });
    const code = (await room(host)).room.code;
    for (let i = 1; i <= 3; i++) {
      const c = await connect(`h${i}@example.com`);
      c.send({ t: 'join', code, setup });
      await c.next((m) => m.t === 'room' && (m.room as { seats: unknown[] }).seats.length === i + 1);
    }
    const late = await connect('late@example.com');
    late.send({ t: 'join', code, setup });
    expect((await late.next((m) => m.t === 'error')).message).toMatch(/full/);
    late.send({ t: 'join', code: 'ZZZZZ', setup });
    expect((await late.next((m) => m.t === 'error')).message).toMatch(/No room/);
    late.send({ t: 'nonsense' });
    expect((await late.next((m) => m.t === 'error')).message).toMatch(/Invalid/);
  });

  it('anyone signed in can watch a game in progress: they get the history and every ball, but cannot bowl', async () => {
    const ann = await connect('wann@example.com');
    ann.send({ t: 'create', patternId: 'house-40', lane: 5, setup });
    const code = (await room(ann)).room.code;
    const fan = await connect('fan@example.com');
    // Not before it starts.
    fan.send({ t: 'watch', code });
    expect((await fan.next((m) => m.t === 'error')).message).toMatch(/hasn't started/);
    const bob = await connect('wbob@example.com');
    bob.send({ t: 'join', code, setup });
    await room(bob);
    ann.send({ t: 'start' });
    await ann.next((m) => m.t === 'room' && (m.room as { status: string }).status === 'playing');
    ann.send(shot(0));
    await bob.next((m) => m.t === 'shot');

    // Listed, with the bowlers' scores so far.
    const listed = (await app.inject({ method: 'GET', url: '/api/live/rooms', headers: { 'x-test-user': 'fan@example.com' } })).json();
    const entry = listed.rooms.find((r: { code: string }) => r.code === code);
    expect(entry).toMatchObject({ lane: 5, frame: 1, watchers: 0 });
    expect(entry.bowlers.map((b: { name: string }) => b.name)).toHaveLength(2);
    expect((await app.inject({ method: 'GET', url: '/api/live/rooms' })).statusCode).toBe(401);

    fan.send({ t: 'watch', code: code.toLowerCase() });
    expect(((await fan.next((m) => m.t === 'history')).shots as unknown[]).length).toBe(1);
    const view = await fan.next((m) => m.t === 'room');
    expect(view.room).toMatchObject({ watching: true, watchers: 1, seq: 1, current: 1 });
    expect((view.room as { seats: { isYou: boolean }[] }).seats.every((s) => !s.isYou)).toBe(true);
    // The bowlers see that someone is watching.
    await bob.next((m) => m.t === 'room' && (m.room as { watchers: number }).watchers === 1);

    // A watcher can't bowl, even if it's "nobody's" turn from their side.
    fan.send(shot(1));
    expect((await fan.next((m) => m.t === 'error')).message).toMatch(/watching/);
    // They see the next ball.
    bob.send(shot(1));
    expect((await fan.next((m) => m.t === 'shot')).shot).toMatchObject({ seq: 1, seat: 1 });

    // Leaving (or dropping) stops it.
    fan.send({ t: 'leave' });
    await ann.next(
      (m) => m.t === 'room' && (m.room as { watchers: number; seq: number }).watchers === 0 && (m.room as { seq: number }).seq === 2,
    );
    const fan2 = await connect('fan2@example.com');
    fan2.send({ t: 'watch', code });
    await fan2.next((m) => m.t === 'history');
    fan2.ws.terminate();
    await ann.next((m) => m.t === 'room' && (m.room as { watchers: number }).watchers === 0);
  });

  it("each bowler's look (jersey...) is shown to the others; it isn't part of the game", async () => {
    const look = { ...DEFAULT_LOOK, jersey: '#3a86ff', pattern: 'stripes', number: 12, backName: 'ACE' };
    const ann = await connect('looka@example.com');
    ann.send({ t: 'create', patternId: 'house-40', lane: 0, setup: { ...setup, look } });
    const code = (await room(ann)).room.code;
    const bob = await connect('lookb@example.com');
    bob.send({ t: 'join', code, setup });
    const r = (await bob.next((m) => m.t === 'room' && (m.room as { seats: unknown[] }).seats.length === 2)).room as {
      seats: { look?: unknown }[];
    };
    expect(r.seats[0].look).toEqual(look);
    expect(r.seats[1].look).toBeUndefined();
    bob.send({ t: 'join', code: 'ZZZZZ', setup: { ...setup, look: { ...look, jersey: 'blue' } } });
    expect((await bob.next((m) => m.t === 'error')).message).toMatch(/Invalid/);
  });
});
