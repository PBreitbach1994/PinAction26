import type { Db } from './db';

/**
 * Keeps Cloudflare Access in step with the in-game player list, so adding
 * someone in the Admin screen also lets them through Cloudflare Access.
 * Two ways (see docs/DEPLOYMENT.md):
 *  - Access policy (default): each player is an "Emails" include rule on the
 *    game's Access policy (`cloudflarePolicyClient`).
 *  - Email list: a Zero Trust list the policy includes (`cloudflareListClient`).
 *
 * Safety rules:
 *  - Changes are written to an outbox table first and only removed once
 *    Cloudflare has accepted them, so nothing is lost if Cloudflare is down.
 *  - The server only removes emails that an admin removed in-game; it never
 *    deletes emails it didn't put there. Emails already in the list can be
 *    imported into the game instead.
 *
 * API: https://developers.cloudflare.com/api/resources/zero_trust/subresources/gateway/subresources/lists/
 */

export interface ListClient {
  /** What is being kept in sync, for the admin screen. */
  describe(): Promise<string>;
  /** Every email currently in the list (lower-cased). */
  listAll(): Promise<string[]>;
  /** One request that appends and removes. */
  patch(append: string[], remove: string[]): Promise<void>;
}

type Fetch = typeof fetch;

interface Envelope<T> {
  success: boolean;
  errors?: { code: number; message: string }[];
  result: T;
  result_info?: { page: number; per_page: number; total_count?: number; count?: number };
}

const API = 'https://api.cloudflare.com/client/v4';

function caller(token: string, f: Fetch) {
  return async <T>(url: string, init: RequestInit = {}): Promise<Envelope<T>> => {
    const res = await f(url, {
      ...init,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => null)) as Envelope<T> | null;
    if (!res.ok || !body?.success) {
      const msg = body?.errors?.map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${res.status}`;
      throw new Error(`Cloudflare: ${msg}`);
    }
    return body;
  };
}

export function cloudflareListClient(opts: { token: string; accountId: string; listId: string; fetch?: Fetch }): ListClient {
  const base = `${API}/accounts/${encodeURIComponent(opts.accountId)}/gateway/lists/${encodeURIComponent(opts.listId)}`;
  const call = caller(opts.token, opts.fetch ?? fetch);
  return {
    describe: async () => 'your Cloudflare Zero Trust email list',
    async listAll() {
      const out: string[] = [];
      for (let page = 1; page < 100; page++) {
        const r = await call<{ value: string }[]>(`${base}/items?per_page=1000&page=${page}`);
        const items = (r.result ?? []).flat();
        out.push(...items.map((i) => i.value.toLowerCase()));
        if (items.length < 1000) break;
      }
      return out;
    },
    async patch(append, remove) {
      if (!append.length && !remove.length) return;
      await call(base, {
        method: 'PATCH',
        body: JSON.stringify({ append: append.map((value) => ({ value, description: 'Added by PinAction26' })), remove }),
      });
    },
  };
}

/** An Access policy as the API returns it; we only look at a few fields. */
interface Policy {
  id: string;
  name: string;
  decision: string;
  reusable?: boolean;
  include: Rule[];
  [field: string]: unknown;
}
type Rule = { email?: { email: string } } & Record<string, unknown>;
interface AccessApp {
  id: string;
  name: string;
  aud: string;
  policies?: { id: string; name: string; decision: string; reusable?: boolean }[];
}

/** Fields Cloudflare sets itself: never sent back when saving a policy. */
const READ_ONLY = ['id', 'uid', 'created_at', 'updated_at', 'account_id', 'app_count', 'reusable'];

/**
 * Adds and removes "Emails" include rules on an Access policy. Every other
 * rule on the policy (groups, email domains, lists, exclude/require rules,
 * session settings) is left exactly as it is.
 *
 * Which policy: `policyId` if given; otherwise the server finds the Access
 * application whose AUD matches the game's (CF_ACCESS_AUD) and uses its one
 * Allow policy. It refuses to guess if the app has several.
 *
 * A save replaces the whole policy (PUT), so each change re-reads it just
 * before writing and sends back everything it read.
 * API: https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/policies/
 */
export function cloudflarePolicyClient(opts: {
  token: string;
  accountId: string;
  policyId?: string;
  audiences: string[];
  fetch?: Fetch;
}): ListClient {
  const account = `${API}/accounts/${encodeURIComponent(opts.accountId)}/access`;
  const call = caller(opts.token, opts.fetch ?? fetch);
  let target: { url: string; app: string | null } | null = null;

  const resolve = async () => {
    if (target) return target;
    if (opts.policyId) {
      target = { url: `${account}/policies/${encodeURIComponent(opts.policyId)}`, app: null };
      return target;
    }
    const apps: AccessApp[] = [];
    for (let page = 1; page < 50; page++) {
      const r = await call<AccessApp[]>(`${account}/apps?per_page=100&page=${page}`);
      apps.push(...(r.result ?? []));
      if ((r.result ?? []).length < 100) break;
    }
    const app = apps.find((a) => opts.audiences.includes(a.aud));
    if (!app)
      throw new Error("Cloudflare: no Access application has this game's AUD (CF_ACCESS_AUD). Check the AUD, or set CF_ACCESS_POLICY_ID.");
    const allow = (app.policies ?? []).filter((p) => p.decision === 'allow');
    if (allow.length !== 1)
      throw new Error(
        `Cloudflare: the "${app.name}" application has ${allow.length} Allow policies (${allow.map((p) => p.name).join(', ') || 'none'}); set CF_ACCESS_POLICY_ID to choose one.`,
      );
    const p = allow[0];
    // Reusable policies live at the account level; older ones belong to the app.
    target = {
      url:
        p.reusable === false
          ? `${account}/apps/${encodeURIComponent(app.id)}/policies/${encodeURIComponent(p.id)}`
          : `${account}/policies/${encodeURIComponent(p.id)}`,
      app: app.name,
    };
    return target;
  };
  const read = async () => {
    const policy = (await call<Policy>((await resolve()).url)).result;
    if (policy.decision !== 'allow')
      throw new Error(`Cloudflare: policy "${policy.name}" is a ${policy.decision} policy, not Allow; refusing to add players to it.`);
    return policy;
  };
  const emailOf = (r: Rule) => (typeof r.email?.email === 'string' ? r.email.email.toLowerCase() : null);

  return {
    async describe() {
      const p = await read();
      const t = await resolve();
      return `the "${p.name}" Access policy${t.app ? ` on "${t.app}"` : ''}`;
    },
    async listAll() {
      return (await read()).include.map(emailOf).filter((e): e is string => e !== null);
    },
    async patch(append, remove) {
      if (!append.length && !remove.length) return;
      const policy = await read();
      const gone = new Set(remove.map((e) => e.toLowerCase()));
      const have = new Set<string>();
      const include = policy.include.filter((r) => {
        const e = emailOf(r);
        if (e) have.add(e);
        return !(e && gone.has(e));
      });
      for (const e of append) if (!have.has(e.toLowerCase())) include.push({ email: { email: e } });
      // An Allow policy with no include rules lets nobody in: never write one.
      if (!include.length) throw new Error('Cloudflare: that would leave the Access policy with no one allowed; refusing.');
      const body: Record<string, unknown> = { ...policy, include };
      for (const f of READ_ONLY) delete body[f];
      await call((await resolve()).url, { method: 'PUT', body: JSON.stringify(body) });
    },
  };
}

export interface SyncStatus {
  enabled: boolean;
  /** What is kept in sync, e.g. 'the "Players" Access policy on "PinAction26"'. */
  target: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  pending: number;
  /** Emails on the player list that Cloudflare doesn't have yet (as of the last sync). */
  missing: string[];
  /** Emails in the Cloudflare list that aren't on the player list (can be imported). */
  extra: string[];
}

export class CloudflareSync {
  private lastSyncAt: Date | null = null;
  private lastError: string | null = null;
  private snapshot: Set<string> | null = null;
  private target: string | null = null;
  private running: Promise<void> | null = null;

  constructor(
    private db: Db,
    private client: ListClient | null,
    private configAdmins: string[],
  ) {}

  get enabled() {
    return this.client !== null;
  }

  /** Queues a change (in the caller's transaction if one is passed). */
  static async enqueue(db: Db, emails: string[], action: 'add' | 'remove') {
    if (!emails.length) return;
    await db.query(
      `insert into cloudflare_outbox (email, action) select unnest($1::text[]), $2
       on conflict (email) do update set action = excluded.action, attempts = 0, last_error = null, updated_at = now()`,
      [emails, action],
    );
  }

  /** Everyone who should be able to sign in. */
  private async desired(): Promise<string[]> {
    const { rows } = await this.db.query<{ email: string }>('select email from allowed_emails');
    return [...new Set([...rows.map((r) => r.email), ...this.configAdmins])];
  }

  /** Sends queued changes, and queues anyone on the player list who is missing. One run at a time. */
  sync(): Promise<void> {
    if (!this.client) return Promise.resolve();
    if (!this.running) this.running = this.run().finally(() => (this.running = null));
    return this.running;
  }

  private async run() {
    const client = this.client!;
    try {
      this.target ??= await client.describe();
      const current = new Set(await client.listAll());
      const missing = (await this.desired()).filter((e) => !current.has(e));
      // Queue missing people as adds, unless an admin removal is pending for them.
      if (missing.length) {
        await this.db.query(
          `insert into cloudflare_outbox (email, action) select unnest($1::text[]), 'add' on conflict (email) do nothing`,
          [missing],
        );
      }
      const { rows } = await this.db.query<{ email: string; action: 'add' | 'remove' }>('select email, action from cloudflare_outbox');
      const append = rows.filter((r) => r.action === 'add' && !current.has(r.email)).map((r) => r.email);
      const remove = rows.filter((r) => r.action === 'remove' && current.has(r.email)).map((r) => r.email);
      await client.patch(append, remove);
      for (const e of append) current.add(e);
      for (const e of remove) current.delete(e);
      if (rows.length) await this.db.query('delete from cloudflare_outbox where email = any($1)', [rows.map((r) => r.email)]);
      this.snapshot = current;
      if (!this.lastSyncAt || this.lastError || append.length || remove.length)
        console.warn(`Cloudflare sync OK with ${this.target}: ${append.length} added, ${remove.length} removed.`);
      this.lastSyncAt = new Date();
      this.lastError = null;
    } catch (err) {
      if (this.lastError !== (err as Error).message) console.warn(`Cloudflare sync failed: ${(err as Error).message}`);
      this.lastError = (err as Error).message;
      await this.db.query('update cloudflare_outbox set attempts = attempts + 1, last_error = $1', [this.lastError]).catch(() => {});
    }
  }

  async status(): Promise<SyncStatus> {
    const pending = (await this.db.query<{ n: number }>('select count(*)::int as n from cloudflare_outbox')).rows[0].n;
    const desired = await this.desired();
    const snap = this.snapshot;
    return {
      enabled: this.enabled,
      target: this.target,
      lastSyncAt: this.lastSyncAt?.toISOString() ?? null,
      lastError: this.lastError,
      pending,
      missing: snap ? desired.filter((e) => !snap.has(e)) : [],
      extra: snap ? [...snap].filter((e) => !desired.includes(e)).sort() : [],
    };
  }

  /** Adds everyone already in the Cloudflare list to the player list. Returns how many were new. */
  async importFromCloudflare(addedBy: string): Promise<number> {
    if (!this.client) return 0;
    const emails = await this.client.listAll();
    const { rowCount } = await this.db.query(
      `insert into allowed_emails (email, added_by, note) select unnest($1::text[]), $2, 'Imported from Cloudflare' on conflict (email) do nothing`,
      // Config admins are managed by the server's settings, not the list.
      [emails.filter((e) => e.includes('@') && !this.configAdmins.includes(e)), addedBy],
    );
    this.snapshot = new Set(emails);
    return rowCount ?? 0;
  }
}
