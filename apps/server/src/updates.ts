import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError } from './errors';

/**
 * In-game updates. Admins pick a version in the Admin screen; the game
 * server never runs anything on the machine itself. It writes a request
 * file into a folder shared with the host (DEPLOY_DIR), where a small
 * updater service (deploy/updater, installed by deploy/update.sh) picks it
 * up: it checks the version is really on GitHub's main branch, checks it
 * out, rebuilds and restarts the game, and writes its progress back into
 * the same folder for the Admin screen to show. If the new version fails
 * to start, the updater goes back to the one before.
 *
 * Only versions whose quick checks passed on GitHub (type checks, unit and
 * server tests, the Docker build) can be installed, plus the version that
 * ran before this one (roll back). The hour-long browser tests are shown
 * but don't block.
 */

/** The CI jobs that must pass before a version can be installed. */
export const REQUIRED_CHECKS = ['Typecheck, lint, unit tests, build', 'Docker stack'];
export const BROWSER_CHECK = 'Browser tests';
/** An update still "running" after this long is treated as dead. */
const STALE_MS = 45 * 60_000;
const SHA = /^[0-9a-f]{40}$/;

export type CheckState = 'passed' | 'running' | 'failed' | 'none';

export interface Version {
  sha: string;
  short: string;
  message: string;
  author: string;
  date: string;
  quickChecks: CheckState;
  browserTests: CheckState;
  isCurrent: boolean;
  installable: boolean;
}

export interface UpdateJob {
  state: 'queued' | 'running' | 'succeeded' | 'failed';
  sha: string;
  previous: string | null;
  requestedBy: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  message: string | null;
  log: string[];
}

export interface UpdatesOptions {
  /** The folder shared with the host's updater; null turns in-game updates off. */
  dir: string | null;
  /** The version (git commit) this server was built from. */
  version: string;
  /** owner/name on GitHub. */
  repo: string;
  githubToken?: string;
  fetch?: typeof fetch;
  /** How long GitHub answers are reused. */
  cacheMs?: number;
}

type Commit = { sha: string; commit: { message: string; author: { name: string; date: string } } };
type CheckRun = { name: string; status: string; conclusion: string | null };

export class Updates {
  private commits: { at: number; value: Promise<Commit[]> } | null = null;
  /** Check results per commit: kept for good once every check has finished. */
  private checks = new Map<string, { at: number; done: boolean; runs: CheckRun[] }>();
  private fetch: typeof fetch;

  constructor(private opts: UpdatesOptions) {
    this.fetch = opts.fetch ?? fetch;
  }

  get enabled() {
    return !!this.opts.dir;
  }

  private async github<T>(path: string): Promise<T> {
    const res = await this.fetch(`https://api.github.com/repos/${this.opts.repo}${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'PinAction26-updater',
        ...(this.opts.githubToken ? { Authorization: `Bearer ${this.opts.githubToken}` } : {}),
      },
    });
    if (!res.ok) throw new HttpError(502, `GitHub answered ${res.status} (${path.split('?')[0]})`);
    return (await res.json()) as T;
  }

  private recentCommits(): Promise<Commit[]> {
    const ttl = this.opts.cacheMs ?? 60_000;
    if (!this.commits || Date.now() - this.commits.at > ttl) {
      const value = this.github<Commit[]>('/commits?sha=main&per_page=20');
      this.commits = { at: Date.now(), value };
      value.catch(() => (this.commits = null));
    }
    return this.commits.value;
  }

  private async checkRuns(sha: string): Promise<CheckRun[]> {
    const ttl = this.opts.cacheMs ?? 60_000;
    const hit = this.checks.get(sha);
    if (hit && (hit.done || Date.now() - hit.at < ttl)) return hit.runs;
    const { check_runs } = await this.github<{ check_runs: CheckRun[] }>(`/commits/${sha}/check-runs?per_page=50`);
    const runs = check_runs.map((r) => ({ name: r.name, status: r.status, conclusion: r.conclusion }));
    const done = runs.length > 0 && runs.every((r) => r.status === 'completed');
    this.checks.set(sha, { at: Date.now(), done, runs });
    return runs;
  }

  /** Newer versions on main (and the one running), with their checks. */
  async versions(): Promise<Version[]> {
    const commits = await this.recentCommits();
    const current = this.opts.version;
    const i = commits.findIndex((c) => c.sha === current);
    // Newer ones first, then the running one; if the running one isn't in the list, the latest few.
    const shown = i >= 0 ? commits.slice(0, i + 1) : commits.slice(0, 10);
    return Promise.all(
      shown.map(async (c) => {
        const runs = await this.checkRuns(c.sha).catch(() => [] as CheckRun[]);
        const state = (names: string[]): CheckState => {
          const found = names.map((n) => runs.find((r) => r.name === n));
          if (found.some((r) => !r)) return runs.length ? 'failed' : 'none';
          if (found.some((r) => r!.status !== 'completed')) return 'running';
          return found.every((r) => r!.conclusion === 'success') ? 'passed' : 'failed';
        };
        const quickChecks = state(REQUIRED_CHECKS);
        const isCurrent = c.sha === current;
        return {
          sha: c.sha,
          short: c.sha.slice(0, 7),
          message: c.commit.message.split('\n')[0].slice(0, 120),
          author: c.commit.author.name,
          date: c.commit.author.date,
          quickChecks,
          browserTests: state([BROWSER_CHECK]),
          isCurrent,
          installable: !isCurrent && quickChecks === 'passed',
        };
      }),
    );
  }

  private async read(name: string): Promise<string | null> {
    if (!this.opts.dir) return null;
    try {
      return await readFile(join(this.opts.dir, name), 'utf8');
    } catch {
      return null;
    }
  }

  /** The last update (running or finished), and the version to roll back to. */
  async job(): Promise<{ job: UpdateJob | null; previous: string | null; updaterInstalled: boolean }> {
    const [statusRaw, log, prev, updater, queued] = await Promise.all([
      this.read('status.json'),
      this.read('update.log'),
      this.read('previous'),
      this.read('updater-installed'),
      this.read('request.json'),
    ]);
    let job: UpdateJob | null = null;
    if (queued) {
      const q = JSON.parse(queued) as { sha: string; requestedBy?: string; at?: string };
      job = {
        state: 'queued',
        sha: q.sha,
        previous: null,
        requestedBy: q.requestedBy ?? null,
        startedAt: q.at ?? null,
        finishedAt: null,
        message: null,
        log: [],
      };
    } else if (statusRaw) {
      try {
        const s = JSON.parse(statusRaw) as Omit<UpdateJob, 'log'>;
        const stale = s.state === 'running' && s.startedAt && Date.now() - Date.parse(s.startedAt) > STALE_MS;
        job = {
          ...s,
          state: stale ? 'failed' : s.state,
          message: stale ? 'The updater stopped answering.' : s.message,
          log: (log ?? '').split('\n').slice(-200),
        };
      } catch {
        job = null;
      }
    }
    const p = prev?.trim() ?? '';
    return { job, previous: SHA.test(p) && p !== this.opts.version ? p : null, updaterInstalled: !!updater };
  }

  async status() {
    const base = { enabled: this.enabled, current: this.opts.version, repo: this.opts.repo };
    if (!this.enabled) return { ...base, job: null, previous: null, updaterInstalled: false, versions: [], error: null };
    const j = await this.job();
    let versions: Version[] = [];
    let error: string | null = null;
    try {
      versions = await this.versions();
    } catch (e) {
      error = (e as Error).message;
    }
    return { ...base, ...j, versions, error };
  }

  /** Asks the updater to install `sha` (a version that passed its checks, or the previous one). */
  async request(sha: string, requestedBy: string) {
    if (!this.opts.dir) throw new HttpError(409, 'In-game updates are off on this server');
    if (!SHA.test(sha)) throw new HttpError(400, 'Unknown version');
    const { job, previous, updaterInstalled } = await this.job();
    if (!updaterInstalled) throw new HttpError(409, 'The updater is not installed on this machine yet');
    if (job && (job.state === 'queued' || job.state === 'running')) throw new HttpError(409, 'An update is already under way');
    if (sha === this.opts.version) throw new HttpError(409, 'That version is already running');
    if (sha !== previous) {
      const v = (await this.versions()).find((x) => x.sha === sha);
      if (!v) throw new HttpError(404, 'That version is not one of the newer versions on main');
      if (!v.installable)
        throw new HttpError(
          409,
          `That version can't be installed: its quick checks have ${v.quickChecks === 'running' ? 'not finished' : 'not passed'}`,
        );
    }
    await mkdir(this.opts.dir, { recursive: true });
    const tmp = join(this.opts.dir, `.request-${process.pid}.json`);
    await writeFile(
      tmp,
      JSON.stringify({ sha, requestedBy: requestedBy.replace(/[^A-Za-z0-9@._ -]/g, '').slice(0, 80), at: new Date().toISOString() }),
    );
    await rename(tmp, join(this.opts.dir, 'request.json'));
  }

  /** Whether the shared folder is there (for the health check). */
  async ready(): Promise<boolean> {
    if (!this.opts.dir) return false;
    try {
      return (await stat(this.opts.dir)).isDirectory();
    } catch {
      return false;
    }
  }
}
