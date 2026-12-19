import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ShotRecord } from '@pinaction/core';
import { createTestApp } from './helpers';
import { leagueWeekNotices, type Subscription } from '../src/push';

/** Every push message "sent", by endpoint. Endpoints ending in /gone are expired devices. */
const sent: { endpoint: string; payload: { title: string; body: string; url: string } }[] = [];
let t: Awaited<ReturnType<typeof createTestApp>>;
let app: FastifyInstance;
beforeAll(async () => {
  t = await createTestApp(true, false, {
    pushSender: async (sub: Subscription, payload: string) => {
      if (sub.endpoint.endsWith('/gone')) return false;
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
      return true;
    },
  });
  app = t.app;
});
beforeEach(() => void sent.splice(0));
afterAll(async () => t.close());

const api = (method: 'GET' | 'POST', url: string, user: string, body?: unknown) =>
  app.inject({ method, url, payload: body as object, headers: { 'x-test-user': user } });
const device = (name: string) => ({ endpoint: `https://push.example.com/${name}`, keys: { p256dh: 'BKey', auth: 'auth' } });
const STRIKE: ShotRecord = { standing: [], placements: [], gutter: false, track: [] };
const setup = { styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark' };
const idOf = async (user: string) => (await api('GET', '/api/me', user)).json().user.id as string;

describe('turn notifications', () => {
  it('gives out a stable public key; devices subscribe and unsubscribe; only https push services', async () => {
    const k1 = (await api('GET', '/api/push', 'ann@example.com')).json();
    expect(k1.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    expect(k1.devices).toBe(0);
    expect((await api('POST', '/api/push/subscribe', 'ann@example.com', device('ann-phone'))).statusCode).toBe(204);
    expect((await api('POST', '/api/push/subscribe', 'ann@example.com', { ...device('x'), endpoint: 'http://evil/x' })).statusCode).toBe(
      400,
    );
    const k2 = (await api('GET', '/api/push', 'ann@example.com')).json();
    expect(k2).toEqual({ publicKey: k1.publicKey, devices: 1 });

    const res = (await api('POST', '/api/push/test', 'ann@example.com')).json();
    expect(res.sent).toBe(1);
    expect(sent[0]).toMatchObject({ endpoint: 'https://push.example.com/ann-phone', payload: { title: 'PinAction26' } });

    await api('POST', '/api/push/unsubscribe', 'ann@example.com', { endpoint: device('ann-phone').endpoint });
    expect((await api('GET', '/api/push', 'ann@example.com')).json().devices).toBe(0);
    expect((await app.inject({ method: 'GET', url: '/api/push' })).statusCode).toBe(401);
  });

  it('a duel: the opponent hears about the challenge, then that it is their turn; expired devices are dropped', async () => {
    await api('POST', '/api/push/subscribe', 'fay@example.com', device('fay'));
    await api('POST', '/api/push/subscribe', 'fay@example.com', device('gone'));
    const fay = await idOf('fay@example.com');
    const duel = (await api('POST', '/api/duels', 'eve@example.com', { opponentId: fay, patternId: 'house-40' })).json().id;
    await t.push.flush();
    expect(sent.map((s) => s.payload.title)).toEqual(['New duel']);
    expect(sent[0].payload.body).toMatch(/challenged you/);
    expect((await api('GET', '/api/push', 'fay@example.com')).json().devices).toBe(1); // the expired one is gone

    sent.splice(0);
    const g = (await api('POST', `/api/duels/${duel}/game`, 'eve@example.com', setup)).json().id;
    for (let seq = 0; seq < 12; seq++) await api('POST', `/api/games/${g}/rolls`, 'eve@example.com', { seq, record: STRIKE });
    await t.push.flush();
    expect(sent.map((s) => [s.endpoint, s.payload.title])).toEqual([['https://push.example.com/fay', 'Your turn in a duel']]);
  });

  it('nothing is sent for something that did not happen (the outbox is in the same transaction)', async () => {
    await api('POST', '/api/push/subscribe', 'gus@example.com', device('gus'));
    // Challenging someone who doesn't exist fails, and queues nothing.
    await api('POST', '/api/duels', 'hal@example.com', { opponentId: '00000000-0000-4000-8000-000000000000', patternId: 'house-40' });
    expect(await t.push.flush()).toBe(0);
  });

  it('league nights: each week is announced once, to the bowlers in it', async () => {
    await api('POST', '/api/push/subscribe', 'lea@example.com', device('lea'));
    const start = new Date().toISOString().slice(0, 10);
    const id = (
      await api('POST', '/api/leagues', 'lea@example.com', {
        name: 'Notify League',
        patternId: 'house-40',
        gamesPerWeek: 1,
        weeks: 5,
        startDate: start,
        handicapBase: 220,
        handicapPct: 0,
      })
    ).json().id;
    expect(id).toBeTruthy();
    await leagueWeekNotices(t.pool);
    await leagueWeekNotices(t.pool); // twice: still one notice
    // A week later, week 2.
    await leagueWeekNotices(t.pool, Date.now() + 7 * 86_400_000);
    await t.push.flush();
    const mine = sent.filter((s) => s.endpoint.endsWith('/lea'));
    expect(mine.map((s) => s.payload.title)).toEqual(['Notify League: week 1 is open', 'Notify League: week 2 is open']);
  });

  it('a tournament: both bowlers hear their match is ready', async () => {
    for (const u of ['ta', 'tb']) await api('POST', '/api/push/subscribe', `${u}@example.com`, device(u));
    const id = (await api('POST', '/api/tournaments', 'ta@example.com', { name: 'Ping Open', patternId: 'house-40' })).json().id;
    await api('POST', `/api/tournaments/${id}/join`, 'tb@example.com');
    await api('POST', `/api/tournaments/${id}/start`, 'ta@example.com');
    await t.push.flush();
    expect(sent.map((s) => [s.endpoint.split('/').pop(), s.payload.title]).sort()).toEqual([
      ['ta', 'Ping Open: your match is ready'],
      ['tb', 'Ping Open: your match is ready'],
    ]);
  });
});

describe('the real web-push request', () => {
  it("is signed with this server's stored key, for the push service's origin, and encrypted for the device", async () => {
    const { generateRequestDetails } = await import('web-push');
    const { createECDH, randomBytes } = await import('node:crypto');
    const { importJWK, jwtVerify } = await import('jose');
    const { rows } = await t.pool.query<{ value: { publicKey: string; privateKey: string } }>(
      `select value from app_keys where name = 'vapid'`,
    );
    const keys = rows[0].value;
    // A device's keys, as a browser makes them.
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const sub = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/device-token',
      keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') },
    };
    const req = generateRequestDetails(sub, JSON.stringify({ title: 'Hi' }), {
      vapidDetails: { subject: 'https://example.com', publicKey: keys.publicKey, privateKey: keys.privateKey },
    });
    const auth = String(req.headers.Authorization);
    const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(auth)!;
    expect(k).toBe(keys.publicKey);
    const pub = Buffer.from(keys.publicKey, 'base64url');
    const key = await importJWK(
      { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') },
      'ES256',
    );
    const { payload } = await jwtVerify(jwt, key);
    expect(payload).toMatchObject({ aud: 'https://fcm.googleapis.com', sub: 'https://example.com' });
    expect(req.headers['Content-Encoding']).toBe('aes128gcm');
    expect((req.body as Buffer).length).toBeGreaterThan(86); // header + ciphertext, not the plain text
    expect((req.body as Buffer).includes(Buffer.from('"title"'))).toBe(false);
  });
});
