import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { CONFIG_ADMIN, createTestApp } from './helpers';
import { BROWSER_CHECK, REQUIRED_CHECKS, Updates } from '../src/updates';

/** A pretend GitHub: four commits on main, newest first; the oldest is the one running. */
const sha = (c: string) => c.repeat(40);
const RUNNING = sha('a');
const commits = [
  { sha: sha('d'), commit: { message: 'Checks still running', author: { name: 'Claude', date: '2026-12-20T10:03:00Z' } } },
  { sha: sha('c'), commit: { message: 'Broken build\n\nmore', author: { name: 'Claude', date: '2026-12-20T10:02:00Z' } } },
  { sha: sha('b'), commit: { message: 'Good version', author: { name: 'Claude', date: '2026-12-20T10:01:00Z' } } },
  { sha: RUNNING, commit: { message: 'What runs now', author: { name: 'Claude', date: '2026-12-20T10:00:00Z' } } },
];
const run = (name: string, conclusion: string | null) => ({ name, status: conclusion ? 'completed' : 'in_progress', conclusion });
const checks: Record<string, unknown[]> = {
  [sha('d')]: [run(REQUIRED_CHECKS[0], null), run(REQUIRED_CHECKS[1], null), run(BROWSER_CHECK, null)],
  [sha('c')]: [run(REQUIRED_CHECKS[0], 'failure'), run(REQUIRED_CHECKS[1], 'success'), run(BROWSER_CHECK, 'failure')],
  [sha('b')]: [run(REQUIRED_CHECKS[0], 'success'), run(REQUIRED_CHECKS[1], 'success'), run(BROWSER_CHECK, null)],
  [RUNNING]: [run(REQUIRED_CHECKS[0], 'success'), run(REQUIRED_CHECKS[1], 'success'), run(BROWSER_CHECK, 'success')],
};
const calls: string[] = [];
const fakeGithub = (async (url: string) => {
  calls.push(url);
  const u = new URL(url);
  const m = /\/commits\/([0-9a-f]{40})\/check-runs$/.exec(u.pathname);
  const body = m ? { check_runs: checks[m[1]] ?? [] } : commits;
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

let dir: string;
let t: Awaited<ReturnType<typeof createTestApp>>;
let app: FastifyInstance;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pa26-deploy-'));
  t = await createTestApp(true, false, {
    updates: new Updates({ dir, version: RUNNING, repo: 'owner/repo', fetch: fakeGithub, cacheMs: 0 }),
  });
  app = t.app;
});
afterAll(async () => {
  await t.close();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  for (const f of ['request.json', 'status.json', 'update.log', 'previous', 'updater-installed']) await rm(join(dir, f), { force: true });
  await writeFile(join(dir, 'updater-installed'), '1');
});

const api = (method: 'GET' | 'POST', body?: unknown, user = CONFIG_ADMIN) =>
  app.inject({ method, url: '/api/admin/updates', payload: body as object, headers: { 'x-test-user': user } });

describe('in-game updates', () => {
  it('lists the newer versions with their checks; only ones whose quick checks passed can be installed', async () => {
    const s = (await api('GET')).json();
    expect(s).toMatchObject({ enabled: true, current: RUNNING, updaterInstalled: true, job: null, previous: null, error: null });
    const v = Object.fromEntries(s.versions.map((x: { short: string }) => [x.short, x]));
    expect(v.ddddddd).toMatchObject({ quickChecks: 'running', installable: false });
    expect(v.ccccccc).toMatchObject({ quickChecks: 'failed', message: 'Broken build', installable: false });
    expect(v.bbbbbbb).toMatchObject({ quickChecks: 'passed', browserTests: 'running', installable: true });
    expect(v.aaaaaaa).toMatchObject({ isCurrent: true, installable: false, browserTests: 'passed' });
    expect(calls.every((c) => c.startsWith('https://api.github.com/repos/owner/repo/'))).toBe(true);
  });

  it('admins only', async () => {
    expect((await api('GET', undefined, 'someone@example.com')).statusCode).toBe(403);
    expect((await api('POST', { sha: sha('b') }, 'someone@example.com')).statusCode).toBe(403);
  });

  it('asks the updater for a passing version (a request file), and refuses anything else', async () => {
    expect((await api('POST', { sha: sha('c') })).statusCode).toBe(409); // failed checks
    expect((await api('POST', { sha: sha('d') })).statusCode).toBe(409); // still running
    expect((await api('POST', { sha: sha('e') })).statusCode).toBe(404); // not on main
    expect((await api('POST', { sha: RUNNING })).statusCode).toBe(409); // already running
    expect((await api('POST', { sha: 'main; rm -rf /' })).statusCode).toBe(400);
    const ok = await api('POST', { sha: sha('b') });
    expect(ok.statusCode, ok.body).toBe(202);
    const req = JSON.parse(await readFile(join(dir, 'request.json'), 'utf8'));
    expect(req).toMatchObject({ sha: sha('b'), requestedBy: CONFIG_ADMIN });
    expect(ok.json().job).toMatchObject({ state: 'queued', sha: sha('b') });
    // One at a time.
    expect((await api('POST', { sha: sha('b') })).statusCode).toBe(409);
  });

  it("shows the updater's progress and log, and offers a roll back to the version before", async () => {
    await writeFile(
      join(dir, 'status.json'),
      JSON.stringify({
        state: 'succeeded',
        sha: RUNNING,
        previous: sha('9'),
        requestedBy: CONFIG_ADMIN,
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        message: null,
      }),
    );
    await writeFile(join(dir, 'update.log'), 'line 1\nPinAction26 is running\n');
    await writeFile(join(dir, 'previous'), `${sha('9')}\n`);
    const s = (await api('GET')).json();
    expect(s.job).toMatchObject({ state: 'succeeded', log: ['line 1', 'PinAction26 is running', ''] });
    expect(s.previous).toBe(sha('9'));
    // The previous version isn't in the newer list, but rolling back to it is allowed.
    expect((await api('POST', { sha: sha('9') })).statusCode).toBe(202);
  });

  it('a running update blocks others; one that stopped answering long ago counts as failed', async () => {
    await writeFile(
      join(dir, 'status.json'),
      JSON.stringify({ state: 'running', sha: sha('b'), previous: RUNNING, startedAt: new Date().toISOString() }),
    );
    expect((await api('POST', { sha: sha('b') })).statusCode).toBe(409);
    await writeFile(
      join(dir, 'status.json'),
      JSON.stringify({ state: 'running', sha: sha('b'), previous: RUNNING, startedAt: new Date(Date.now() - 3600_000).toISOString() }),
    );
    expect((await api('GET')).json().job).toMatchObject({ state: 'failed', message: 'The updater stopped answering.' });
  });

  it('needs the updater installed on the machine', async () => {
    await rm(join(dir, 'updater-installed'));
    expect((await api('GET')).json().updaterInstalled).toBe(false);
    expect((await api('POST', { sha: sha('b') })).json().error).toMatch(/not installed/);
  });

  it('off unless the server is given the shared folder; the health check says which version runs', async () => {
    const off = new Updates({ dir: null, version: RUNNING, repo: 'owner/repo', fetch: fakeGithub });
    expect(await off.status()).toMatchObject({ enabled: false, versions: [] });
    await expect(off.request(sha('b'), 'x')).rejects.toThrow(/off/);
    expect((await app.inject({ method: 'GET', url: '/api/health' })).json()).toHaveProperty('version');
  });

  it('server health: load, memory, database times and the slowest calls (admins only)', async () => {
    await app.inject({ method: 'GET', url: '/api/me', headers: { 'x-test-user': CONFIG_ADMIN } });
    const r = await app.inject({ method: 'GET', url: '/api/admin/health', headers: { 'x-test-user': CONFIG_ADMIN } });
    expect(r.statusCode).toBe(200);
    const h = r.json();
    expect(h).toMatchObject({ cpus: expect.any(Number), dbPingMs: expect.any(Number), dbWriteMs: expect.any(Number) });
    expect(h.load).toHaveLength(3);
    expect(h.memory.serverMb).toBeGreaterThan(0);
    expect(h.slowest.map((x: { key: string }) => x.key)).toContain('GET /api/me');
    expect(
      (await app.inject({ method: 'GET', url: '/api/admin/health', headers: { 'x-test-user': 'someone@example.com' } })).statusCode,
    ).toBe(403);
  });
});
