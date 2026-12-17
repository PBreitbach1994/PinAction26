import type { Db } from './db';

/**
 * Keeps a Cloudflare Zero Trust email list in step with the in-game player
 * list, so adding someone in the Admin screen also lets them through
 * Cloudflare Access (the Access policy includes the list).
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

export function cloudflareListClient(opts: { token: string; accountId: string; listId: string; fetch?: Fetch }): ListClient {
  const f = opts.fetch ?? fetch;
  const base = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(opts.accountId)}/gateway/lists/${encodeURIComponent(opts.listId)}`;
  const call = async <T>(url: string, init: RequestInit = {}): Promise<Envelope<T>> => {
    const res = await f(url, {
      ...init,
      headers: { authorization: `Bearer ${opts.token}`, 'content-type': 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => null)) as Envelope<T> | null;
    if (!res.ok || !body?.success) {
      const msg = body?.errors?.map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${res.status}`;
      throw new Error(`Cloudflare: ${msg}`);
    }
    return body;
  };
  return {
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

export interface SyncStatus {
  enabled: boolean;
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
      this.lastSyncAt = new Date();
      this.lastError = null;
    } catch (err) {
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
