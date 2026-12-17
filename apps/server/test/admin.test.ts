import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { CONFIG_ADMIN, createTestApp } from './helpers';

// Player list ON: only listed emails (and the config admin) may play.
let t: Awaited<ReturnType<typeof createTestApp>>;
let app: FastifyInstance;
beforeAll(async () => {
  t = await createTestApp(true, true);
  app = t.app;
});
afterAll(async () => t.close());

function api(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, user: string, body?: unknown) {
  return app.inject({ method, url, payload: body as object, headers: { 'x-test-user': user } });
}
const members = async () =>
  (await api('GET', '/api/admin/members', CONFIG_ADMIN)).json().members as { email: string; admin: boolean; fromConfig: boolean }[];

describe('player list', () => {
  it('keeps out people who are not on it, without creating a profile', async () => {
    const res = await api('GET', '/api/me', 'stranger@example.com');
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toMatch(/not on the player list/);
    const { rows } = await t.pool.query(`select 1 from users where email = 'stranger@example.com'`);
    expect(rows).toHaveLength(0);
  });

  it('always lets the configured admin in, as an admin', async () => {
    const res = await api('GET', '/api/me', CONFIG_ADMIN);
    expect(res.statusCode).toBe(200);
    expect(res.json().user.admin).toBe(true);
  });

  it('admins add people (case-insensitive, duplicates ignored) and they can then play', async () => {
    const add = await api('POST', '/api/admin/members', CONFIG_ADMIN, {
      emails: ['Pat@Example.com', 'pat@example.com', ' lee@example.com '],
    });
    expect(add.statusCode).toBe(201);
    expect(add.json().added).toBe(2);
    const me = await api('GET', '/api/me', 'pat@example.com');
    expect(me.statusCode).toBe(200);
    expect(me.json().user.admin).toBe(false);
    expect((await api('POST', '/api/admin/members', CONFIG_ADMIN, { emails: ['pat@example.com'] })).json().added).toBe(0);
  });

  it('rejects bad emails', async () => {
    for (const emails of [['not-an-email'], [], Array.from({ length: 201 }, (_, i) => `p${i}@x.com`)]) {
      expect((await api('POST', '/api/admin/members', CONFIG_ADMIN, { emails })).statusCode).toBe(400);
    }
  });

  it('only admins can see or change the list', async () => {
    expect((await api('GET', '/api/admin/members', 'pat@example.com')).statusCode).toBe(403);
    expect((await api('POST', '/api/admin/members', 'pat@example.com', { emails: ['x@y.com'] })).statusCode).toBe(403);
    expect((await api('DELETE', '/api/admin/members/lee@example.com', 'pat@example.com')).statusCode).toBe(403);
    expect((await api('GET', '/api/admin/members', 'stranger@example.com')).statusCode).toBe(403);
  });

  it('lists members with their profile details once they have signed in', async () => {
    const list = await members();
    expect(list.map((m) => m.email)).toEqual([CONFIG_ADMIN, 'lee@example.com', 'pat@example.com']);
    expect(list[0]).toMatchObject({ admin: true, fromConfig: true });
    expect(list.find((m) => m.email === 'pat@example.com')).toMatchObject({ displayName: 'Pat', games: 0 });
    expect(list.find((m) => m.email === 'lee@example.com')).toMatchObject({ displayName: null });
  });

  it('promotes an admin, who can then manage the list', async () => {
    expect((await api('PATCH', '/api/admin/members/pat@example.com', CONFIG_ADMIN, { admin: true })).statusCode).toBe(200);
    expect((await api('POST', '/api/admin/members', 'pat@example.com', { emails: ['sam@example.com'] })).statusCode).toBe(201);
  });

  it('protects the configured admin', async () => {
    expect((await api('DELETE', `/api/admin/members/${CONFIG_ADMIN}`, 'pat@example.com')).statusCode).toBe(409);
    expect((await api('PATCH', `/api/admin/members/${CONFIG_ADMIN}`, 'pat@example.com', { admin: false })).statusCode).toBe(409);
  });

  it('removing someone locks them out but keeps their games', async () => {
    const id = (
      await api('POST', '/api/games', 'lee@example.com', {
        patternId: 'house-40',
        players: [{ name: 'Lee', styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers: false, isMe: true }],
      })
    ).json().id;
    expect((await api('DELETE', '/api/admin/members/lee@example.com', CONFIG_ADMIN)).statusCode).toBe(204);
    expect((await api('GET', '/api/me', 'lee@example.com')).statusCode).toBe(403);
    const { rows } = await t.pool.query('select 1 from games where id = $1', [id]);
    expect(rows).toHaveLength(1);
    expect((await api('DELETE', '/api/admin/members/lee@example.com', CONFIG_ADMIN)).statusCode).toBe(404);
  });
});

describe('never without an admin', () => {
  it('refuses to remove or demote the last admin when no config admin exists', async () => {
    // A server with no ADMIN_EMAILS: the only admin is an in-game one.
    const { buildApp } = await import('../src/app');
    const { testAuth } = await import('./helpers');
    const solo = buildApp({ pool: t.pool, authenticate: testAuth, signInConfigured: true, policy: { configAdmins: [], playerList: true } });
    await t.pool.query(`update allowed_emails set is_admin = false`);
    await t.pool.query(
      `insert into allowed_emails (email, is_admin) values ('only@example.com', true) on conflict (email) do update set is_admin = true`,
    );
    const call = (method: 'PATCH' | 'DELETE', body?: unknown) =>
      solo.inject({
        method,
        url: '/api/admin/members/only@example.com',
        payload: body as object,
        headers: { 'x-test-user': 'only@example.com' },
      });
    expect((await call('PATCH', { admin: false })).statusCode).toBe(409);
    expect((await call('DELETE')).statusCode).toBe(409);
    await solo.close();
  });
});
