import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { CloudflareSync, cloudflareListClient } from '../src/cloudflare';
import { createTestDb, testAuth } from './helpers';

/**
 * A fake of the Cloudflare lists API, following the documented shapes:
 *  GET   .../gateway/lists/{id}/items?per_page=&page=  -> { success, result: [{ value }] }
 *  PATCH .../gateway/lists/{id}  { append: [{ value, description }], remove: [string] }
 */
function fakeCloudflare(initial: string[] = []) {
  const items = new Set(initial);
  const calls: { method: string; url: string; body?: unknown; auth?: string }[] = [];
  let down = false;
  const fakeFetch = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body, auth: (init.headers as Record<string, string>).authorization });
    const json = (status: number, data: unknown) =>
      new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (down) return json(503, { success: false, errors: [{ code: 10000, message: 'unavailable' }], result: null });
    if (!url.startsWith('https://api.cloudflare.com/client/v4/accounts/acct/gateway/lists/list1'))
      return json(404, { success: false, errors: [{ code: 7003, message: 'no route' }] });
    if (method === 'GET') {
      const page = Number(new URL(url).searchParams.get('page'));
      const all = [...items].map((value) => ({ value }));
      return json(200, { success: true, result: all.slice((page - 1) * 1000, page * 1000) });
    }
    for (const a of body.append) items.add(a.value);
    for (const r of body.remove) items.delete(r);
    return json(200, { success: true, result: {} });
  }) as typeof globalThis.fetch;
  return { fetch: fakeFetch, items, calls, setDown: (v: boolean) => (down = v) };
}

const ADMIN = 'boss@example.com';
let db: Awaited<ReturnType<typeof createTestDb>>;
let cf: ReturnType<typeof fakeCloudflare>;
let sync: CloudflareSync;
let app: FastifyInstance;

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => db.drop());
beforeEach(async () => {
  await db.pool.query('delete from allowed_emails; delete from cloudflare_outbox');
  cf = fakeCloudflare(['someone-from-another-app@x.com']);
  sync = new CloudflareSync(db.pool, cloudflareListClient({ token: 'tok', accountId: 'acct', listId: 'list1', fetch: cf.fetch }), [ADMIN]);
  app = buildApp({
    pool: db.pool,
    authenticate: testAuth,
    signInConfigured: true,
    policy: { configAdmins: [ADMIN], playerList: true },
    cloudflare: sync,
  });
  await app.ready();
});

const api = (method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown) =>
  app.inject({ method, url, payload: body as object, headers: { 'x-test-user': ADMIN } });

describe('Cloudflare list sync', () => {
  it('adding players in-game adds them to the Cloudflare list (with the API token)', async () => {
    expect((await api('POST', '/api/admin/members', { emails: ['New@Example.com', 'two@example.com'] })).statusCode).toBe(201);
    expect([...cf.items].sort()).toEqual(['boss@example.com', 'new@example.com', 'someone-from-another-app@x.com', 'two@example.com']);
    const patch = cf.calls.find((c) => c.method === 'PATCH')!;
    expect(patch.auth).toBe('Bearer tok');
    expect(patch.body).toMatchObject({ remove: [] });
    expect((patch.body as { append: { value: string }[] }).append.map((a) => a.value).sort()).toEqual([
      'boss@example.com',
      'new@example.com',
      'two@example.com',
    ]);
  });

  it('removing a player removes only them, never emails it did not add', async () => {
    await api('POST', '/api/admin/members', { emails: ['gone@example.com'] });
    expect((await api('DELETE', '/api/admin/members/gone@example.com')).statusCode).toBe(204);
    expect(cf.items.has('gone@example.com')).toBe(false);
    expect(cf.items.has('someone-from-another-app@x.com')).toBe(true);
  });

  it('keeps changes while Cloudflare is down and sends them when it is back', async () => {
    cf.setDown(true);
    await api('POST', '/api/admin/members', { emails: ['later@example.com'] });
    let status = (await api('GET', '/api/admin/members')).json().cloudflare;
    expect(status.pending).toBeGreaterThan(0);
    expect(status.lastError).toMatch(/unavailable/);
    cf.setDown(false);
    status = (await api('POST', '/api/admin/cloudflare/sync')).json().cloudflare;
    expect(status).toMatchObject({ pending: 0, lastError: null, missing: [] });
    expect(cf.items.has('later@example.com')).toBe(true);
  });

  it('reports emails only in Cloudflare and can import them', async () => {
    await sync.sync();
    expect((await sync.status()).extra).toEqual(['someone-from-another-app@x.com']);
    const res = await api('POST', '/api/admin/cloudflare/import');
    expect(res.json().added).toBe(1);
    const { rows } = await db.pool.query(`select note from allowed_emails where email = 'someone-from-another-app@x.com'`);
    expect(rows[0].note).toBe('Imported from Cloudflare');
  });

  it('adds anyone on the player list that Cloudflare is missing (e.g. added before sync was set up)', async () => {
    await db.pool.query(`insert into allowed_emails (email) values ('early@example.com')`);
    await sync.sync();
    expect(cf.items.has('early@example.com')).toBe(true);
  });

  it('is reported as off when not configured', async () => {
    const off = buildApp({
      pool: db.pool,
      authenticate: testAuth,
      signInConfigured: true,
      policy: { configAdmins: [ADMIN], playerList: true },
    });
    const res = await off.inject({ method: 'GET', url: '/api/admin/members', headers: { 'x-test-user': ADMIN } });
    expect(res.json().cloudflare).toEqual({ enabled: false });
    expect((await off.inject({ method: 'POST', url: '/api/admin/cloudflare/sync', headers: { 'x-test-user': ADMIN } })).statusCode).toBe(
      409,
    );
  });
});
