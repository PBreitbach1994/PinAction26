import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The host-side updater (deploy/updater/apply-update.sh), run for real
 * against throwaway git repositories: an "origin" standing in for GitHub and
 * a checkout standing in for the machine. Each version's deploy/update.sh is
 * a stand-in that succeeds or fails on purpose.
 */
const SCRIPT = new URL('../../../deploy/updater/apply-update.sh', import.meta.url).pathname;
let root: string;
let origin: string;
let app: string;
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();

/** Commits a version whose update.sh succeeds (or fails). Returns its sha. */
function commit(message: string, ok = true): string {
  const work = join(root, 'work');
  writeFileSync(
    join(work, 'deploy', 'update.sh'),
    ok ? `echo "PinAction26 is running: ${message}"\n` : 'echo "build failed" >&2; exit 1\n',
  );
  writeFileSync(join(work, 'VERSION'), message);
  git(work, 'add', '-A');
  git(work, 'commit', '-qm', message);
  git(work, 'push', '-q', 'origin', 'main');
  return git(work, 'rev-parse', 'HEAD');
}

const requests = () => join(app, 'deploy-requests');
function run(request: unknown) {
  writeFileSync(join(requests(), 'request.json'), typeof request === 'string' ? request : JSON.stringify(request));
  try {
    execFileSync('bash', [SCRIPT, app], { encoding: 'utf8', stdio: 'pipe' });
  } catch {
    // Failures are reported in status.json.
  }
  return {
    status: JSON.parse(readFileSync(join(requests(), 'status.json'), 'utf8')),
    log: readFileSync(join(requests(), 'update.log'), 'utf8'),
    head: git(app, 'rev-parse', 'HEAD'),
  };
}

let v1: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'pa26-updater-'));
  origin = join(root, 'origin.git');
  git(root, 'init', '-q', '--bare', origin);
  const work = join(root, 'work');
  git(root, 'clone', '-q', origin, work);
  mkdirSync(join(work, 'deploy'));
  // As in the real repository, the shared folder isn't part of it.
  writeFileSync(join(work, '.gitignore'), 'deploy-requests/\n');
  v1 = commit('v1');
  app = join(root, 'app');
  git(root, 'clone', '-q', origin, app);
  mkdirSync(requests());
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('the in-game updater on the machine', () => {
  it('installs a version from main, remembers the one before, and logs it', () => {
    const v2 = commit('v2');
    const r = run({ sha: v2, requestedBy: 'boss@example.com', at: 'now' });
    expect(r.status).toMatchObject({ state: 'succeeded', sha: v2, previous: v1, requestedBy: 'boss@example.com' });
    expect(r.head).toBe(v2);
    expect(r.log).toContain('PinAction26 is running: v2');
    expect(readFileSync(join(requests(), 'previous'), 'utf8').trim()).toBe(v1);
    expect(existsSync(join(requests(), 'request.json'))).toBe(false);
    // Rolling back is just installing the one before.
    expect(run({ sha: v1, requestedBy: 'boss@example.com' }).head).toBe(v1);
  });

  it("refuses a version that isn't on main", () => {
    const before = git(app, 'rev-parse', 'HEAD');
    // A commit only in the checkout (as if planted on the machine), not on GitHub's main.
    writeFileSync(join(app, 'planted'), 'x');
    git(app, 'add', 'planted');
    git(app, 'commit', '-qm', 'planted');
    const planted = git(app, 'rev-parse', 'HEAD');
    git(app, 'checkout', '-q', '--detach', before);
    const r = run({ sha: planted, requestedBy: 'boss@example.com' });
    expect(r.status).toMatchObject({ state: 'failed', message: "That version is not on GitHub's main branch." });
    expect(r.head).toBe(before);
  });

  it('ignores anything in the request but a commit id and a plain name', () => {
    const before = git(app, 'rev-parse', 'HEAD');
    let r = run({ sha: 'main; touch /tmp/pwned', requestedBy: 'x' });
    expect(r.status).toMatchObject({ state: 'failed', message: 'The request had no valid version.' });
    expect(r.head).toBe(before);
    r = run('not json at all');
    expect(r.status.state).toBe('failed');
    const v3 = commit('v3');
    r = run({ sha: v3, requestedBy: 'a"b$(touch /tmp/x)`c`' });
    expect(r.status.state).toBe('succeeded');
    // Only plain characters survive (here it is cut at the first quote).
    expect(r.status.requestedBy).toMatch(/^[A-Za-z0-9@._ -]*$/);
    expect(existsSync('/tmp/x')).toBe(false);
  });

  it("goes back to the running version if the new one doesn't start", () => {
    const good = git(app, 'rev-parse', 'HEAD');
    const broken = commit('broken', false);
    const r = run({ sha: broken, requestedBy: 'boss@example.com' });
    expect(r.status).toMatchObject({ state: 'failed', sha: broken, previous: good });
    expect(r.status.message).toMatch(/went back/);
    expect(r.head).toBe(good);
    expect(r.log).toContain('build failed');
    expect(r.log).toContain(`Back on ${good.slice(0, 7)}`);
  });
});
