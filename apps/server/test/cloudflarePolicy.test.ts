import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CloudflareSync, cloudflarePolicyClient } from '../src/cloudflare';
import { createTestDb } from './helpers';

const ACCOUNT = 'https://api.cloudflare.com/client/v4/accounts/acct/access';
const READ_ONLY = ['id', 'created_at', 'updated_at', 'account_id', 'app_count', 'reusable'];

/**
 * A fake of the Cloudflare Access API with the documented behaviour:
 *  GET .../access/apps                      -> apps with aud and their policies
 *  GET .../access/policies/{id}             -> the policy (with read-only fields)
 *  PUT .../access/policies/{id}             -> replaces the whole policy
 *  GET|PUT .../access/apps/{app}/policies/{id}  (older app-scoped policies)
 * The fake rejects read-only fields in a PUT and a PUT missing name/decision.
 */
function fakeAccess() {
  const policies: Record<string, Record<string, unknown>> = {
    p1: {
      id: 'p1',
      name: 'Players',
      decision: 'allow',
      reusable: true,
      app_count: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      include: [
        { email: { email: 'Owner@Example.com' } },
        { email_domain: { domain: 'family.example' } },
        { email: { email: 'friend@x.com' } },
      ],
      exclude: [{ email: { email: 'banned@x.com' } }],
      require: [],
      session_duration: '720h',
      purpose_justification_required: false,
    },
    deny1: { id: 'deny1', name: 'Block', decision: 'deny', reusable: true, include: [{ everyone: {} }] },
    legacy: { id: 'legacy', name: 'Old players', decision: 'allow', precedence: 1, include: [{ email: { email: 'a@x.com' } }] },
  };
  const apps = [
    {
      id: 'app1',
      name: 'PinAction26',
      aud: 'aud-game',
      policies: [
        { id: 'p1', name: 'Players', decision: 'allow', reusable: true },
        { id: 'deny1', name: 'Block', decision: 'deny', reusable: true },
      ],
    },
    { id: 'app2', name: 'Other app', aud: 'aud-other', policies: [] },
    {
      id: 'app3',
      name: 'Two policies',
      aud: 'aud-two',
      policies: [
        { id: 'p1', name: 'Players', decision: 'allow' },
        { id: 'p2', name: 'Admins', decision: 'allow' },
      ],
    },
    {
      id: 'app4',
      name: 'Legacy app',
      aud: 'aud-legacy',
      policies: [{ id: 'legacy', name: 'Old players', decision: 'allow', reusable: false }],
    },
  ];
  const puts: { url: string; body: Record<string, unknown> }[] = [];
  const json = (status: number, data: unknown) =>
    new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const fail = (status: number, message: string) => json(status, { success: false, errors: [{ code: status, message }], result: null });
  const f = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const path = url.replace(/\?.*$/, '');
    if (path === `${ACCOUNT}/apps` && method === 'GET') return json(200, { success: true, result: apps });
    const m = path.match(/\/access\/(?:apps\/([^/]+)\/)?policies\/([^/]+)$/);
    if (!m || !policies[m[2]]) return fail(404, 'not found');
    const id = m[2];
    if (method === 'GET') return json(200, { success: true, result: policies[id] });
    const body = JSON.parse(String(init.body));
    puts.push({ url: path, body });
    const bad = READ_ONLY.filter((k) => k in body);
    if (bad.length) return fail(400, `read-only fields: ${bad.join(',')}`);
    if (!body.name || !body.decision) return fail(400, 'name and decision are required');
    // PUT replaces: anything not sent is gone.
    policies[id] = { ...body, id, reusable: policies[id].reusable, app_count: policies[id].app_count };
    return json(200, { success: true, result: policies[id] });
  }) as typeof globalThis.fetch;
  return { fetch: f, policies, puts };
}

let db: Awaited<ReturnType<typeof createTestDb>>;
let cf: ReturnType<typeof fakeAccess>;
beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => db.drop());
beforeEach(async () => {
  await db.pool.query('delete from allowed_emails; delete from cloudflare_outbox');
  cf = fakeAccess();
});
const client = (o: { policyId?: string; audiences?: string[] } = {}) =>
  cloudflarePolicyClient({
    token: 'tok',
    accountId: 'acct',
    audiences: o.audiences ?? ['aud-game'],
    policyId: o.policyId,
    fetch: cf.fetch,
  });
const emailsIn = (p: Record<string, unknown>) =>
  (p.include as { email?: { email: string } }[]).filter((r) => r.email).map((r) => r.email!.email);

describe('Cloudflare Access policy sync', () => {
  it("finds the game's app by its AUD and uses its Allow policy", async () => {
    const c = client();
    expect(await c.describe()).toBe('the "Players" Access policy on "PinAction26"');
    expect((await c.listAll()).sort()).toEqual(['friend@x.com', 'owner@example.com']);
  });

  it('adds players as email rules and keeps every other part of the policy', async () => {
    await client().patch(['new@example.com', 'friend@x.com'], []);
    const p = cf.policies.p1;
    expect(emailsIn(p)).toEqual(['Owner@Example.com', 'friend@x.com', 'new@example.com']);
    expect(p.include).toContainEqual({ email_domain: { domain: 'family.example' } });
    expect(p).toMatchObject({
      name: 'Players',
      decision: 'allow',
      exclude: [{ email: { email: 'banned@x.com' } }],
      session_duration: '720h',
    });
    expect(cf.puts[0].url).toBe(`${ACCOUNT}/policies/p1`);
  });

  it('removes only the emails asked for (any case), never other rules', async () => {
    await client().patch([], ['owner@example.com']);
    expect(emailsIn(cf.policies.p1)).toEqual(['friend@x.com']);
    expect(cf.policies.p1.include).toContainEqual({ email_domain: { domain: 'family.example' } });
  });

  it('refuses to leave a policy that lets nobody in', async () => {
    cf.policies.p1.include = [{ email: { email: 'last@x.com' } }];
    await expect(client().patch([], ['last@x.com'])).rejects.toThrow(/no one allowed/);
    expect(cf.puts).toHaveLength(0);
  });

  it('will not add players to a policy that is not Allow', async () => {
    await expect(client({ policyId: 'deny1' }).patch(['x@y.com'], [])).rejects.toThrow(/deny policy/);
    expect(cf.puts).toHaveLength(0);
  });

  it('asks for CF_ACCESS_POLICY_ID when the app has several Allow policies, or no app matches', async () => {
    await expect(client({ audiences: ['aud-two'] }).listAll()).rejects.toThrow(/2 Allow policies \(Players, Admins\).*CF_ACCESS_POLICY_ID/);
    await expect(client({ audiences: ['nope'] }).listAll()).rejects.toThrow(/no Access application has this game's AUD/);
    expect(await client({ audiences: ['nope'], policyId: 'p1' }).listAll()).toHaveLength(2);
  });

  it('uses the app-scoped endpoint for older, non-reusable policies', async () => {
    await client({ audiences: ['aud-legacy'] }).patch(['b@x.com'], []);
    expect(cf.puts[0].url).toBe(`${ACCOUNT}/apps/app4/policies/legacy`);
    expect(cf.puts[0].body.precedence).toBe(1);
    expect(emailsIn(cf.policies.legacy)).toEqual(['a@x.com', 'b@x.com']);
  });

  it('end to end: the player list syncs into the policy, and removal takes only that player out', async () => {
    const sync = new CloudflareSync(db.pool, client(), ['owner@example.com']);
    await db.pool.query(`insert into allowed_emails (email) values ('pal@example.com')`);
    await sync.sync();
    expect(emailsIn(cf.policies.p1)).toEqual(['Owner@Example.com', 'friend@x.com', 'pal@example.com']);
    const status = await sync.status();
    expect(status).toMatchObject({
      target: 'the "Players" Access policy on "PinAction26"',
      lastError: null,
      missing: [],
      extra: ['friend@x.com'],
    });
    await CloudflareSync.enqueue(db.pool, ['pal@example.com'], 'remove');
    await db.pool.query(`delete from allowed_emails where email = 'pal@example.com'`);
    await sync.sync();
    expect(emailsIn(cf.policies.p1)).toEqual(['Owner@Example.com', 'friend@x.com']);
  });
});
