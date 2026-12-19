import { generateVAPIDKeys, sendNotification, WebPushError } from 'web-push';
import { transaction, type Db, type Pool } from './db';
import { inWeek, weekOf } from './leagues';

/**
 * Turn notifications (browser push).
 *
 * Anything that should tell someone "it's your turn" calls `notify` inside
 * its own transaction, which writes to an outbox; so a notice is only sent if
 * what it announces really happened. `Push.flush` (every few seconds) sends
 * the outbox to each of the person's devices with the Web Push protocol and
 * forgets devices the push service says are gone.
 *
 * The VAPID key pair (which identifies this server to the push services) is
 * made on first start and kept in the database, so devices stay subscribed
 * across restarts and updates.
 */

export interface Notice {
  title: string;
  body: string;
  /** Where tapping it goes (a path on this site). */
  url?: string;
  /** Notices with the same tag replace each other on the device. */
  tag?: string;
}

export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Sends one push message (web-push in production; a fake in tests). Resolves to false if the device is gone. */
export type PushSender = (sub: Subscription, payload: string, vapid: VapidKeys & { subject: string }) => Promise<boolean>;

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

/** Queues a notice for some people. Call it inside the transaction that makes it true. */
export async function notify(db: Db, userIds: (string | null | undefined)[], n: Notice) {
  const ids = [...new Set(userIds.filter((u): u is string => !!u))];
  if (!ids.length) return;
  await db.query(`insert into notifications (user_id, title, body, url, tag) select unnest($1::uuid[]), $2, $3, $4, $5`, [
    ids,
    n.title.slice(0, 80),
    n.body.slice(0, 200),
    n.url ?? '/',
    n.tag ?? null,
  ]);
}

export const webPushSender: PushSender = async (sub, payload, vapid) => {
  try {
    await sendNotification(sub, payload, {
      vapidDetails: { subject: vapid.subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
      TTL: 24 * 3600,
    });
    return true;
  } catch (err) {
    // 404 / 410: the subscription has expired or been withdrawn.
    if (err instanceof WebPushError && (err.statusCode === 404 || err.statusCode === 410)) return false;
    throw err;
  }
};

export class Push {
  private keys: VapidKeys | null = null;

  constructor(
    private pool: Pool,
    private opts: { subject: string; sender?: PushSender; log?: (msg: string) => void },
  ) {}

  /** Loads (or on first start, makes) the key pair. */
  async init() {
    await this.pool.query(`insert into app_keys (name, value) values ('vapid', $1) on conflict (name) do nothing`, [
      JSON.stringify(generateVAPIDKeys()),
    ]);
    const { rows } = await this.pool.query<{ value: VapidKeys }>(`select value from app_keys where name = 'vapid'`);
    this.keys = rows[0].value;
    return this;
  }

  get publicKey(): string {
    if (!this.keys) throw new Error('Push not initialised');
    return this.keys.publicKey;
  }

  async subscribe(userId: string, sub: Subscription) {
    await this.pool.query(
      `insert into push_subscriptions (endpoint, user_id, p256dh, auth) values ($1, $2, $3, $4)
       on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
      [sub.endpoint, userId, sub.keys.p256dh, sub.keys.auth],
    );
  }

  async unsubscribe(userId: string, endpoint: string) {
    await this.pool.query(`delete from push_subscriptions where endpoint = $1 and user_id = $2`, [endpoint, userId]);
  }

  async devices(userId: string): Promise<number> {
    const { rows } = await this.pool.query<{ n: number }>(`select count(*)::int as n from push_subscriptions where user_id = $1`, [userId]);
    return rows[0].n;
  }

  private flushing: Promise<number> | null = null;

  /** Sends everything in the outbox. Returns how many push messages went out. */
  flush(): Promise<number> {
    this.flushing ??= this.doFlush().finally(() => (this.flushing = null));
    return this.flushing;
  }

  private async doFlush(): Promise<number> {
    if (!this.keys) return 0;
    const send = this.opts.sender ?? webPushSender;
    const vapid = { ...this.keys, subject: this.opts.subject };
    let sent = 0;
    for (;;) {
      // Take a batch off the outbox (anyone else flushing skips these rows).
      const batch = (
        await this.pool.query<{ id: string; user_id: string; title: string; body: string; url: string; tag: string | null }>(
          `delete from notifications where id in (select id from notifications order by created_at limit 50 for update skip locked)
           returning id, user_id, title, body, url, tag`,
        )
      ).rows;
      if (!batch.length) return sent;
      const subs = (
        await this.pool.query<{ endpoint: string; user_id: string; p256dh: string; auth: string }>(
          `select endpoint, user_id, p256dh, auth from push_subscriptions where user_id = any($1)`,
          [[...new Set(batch.map((b) => b.user_id))]],
        )
      ).rows;
      for (const n of batch) {
        const payload = JSON.stringify({ title: n.title, body: n.body, url: n.url, tag: n.tag });
        for (const s of subs.filter((x) => x.user_id === n.user_id)) {
          try {
            const alive = await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, vapid);
            if (alive) sent++;
            else await this.pool.query(`delete from push_subscriptions where endpoint = $1`, [s.endpoint]);
          } catch (err) {
            // A push service having a bad moment: this notice is dropped for that device (they are only reminders).
            this.opts.log?.(`Push to a device failed: ${(err as Error).message}`);
          }
        }
      }
    }
  }
}

/** League nights: once per league week, tells the bowlers in it that the week is open. */
export async function leagueWeekNotices(pool: Pool, now = Date.now()) {
  const leagues = (
    await pool.query<{ id: string; name: string; start_date: Date; weeks: number; notified_week: number }>(
      `select id, name, start_date, weeks, notified_week from leagues`,
    )
  ).rows;
  for (const l of leagues) {
    const w = weekOf(l, now);
    if (w < 1 || w > l.weeks || w <= l.notified_week) continue;
    await transaction(pool, async (c) => {
      // Claim the week (two servers, or two ticks, can't both send it).
      const claimed = await c.query(`update leagues set notified_week = $2 where id = $1 and notified_week < $2`, [l.id, w]);
      if (!claimed.rowCount) return;
      const members = (
        await c.query<{ user_id: string; joined_at: Date }>(`select user_id, joined_at from league_members where league_id = $1`, [l.id])
      ).rows.filter((m) => inWeek(l, m.joined_at, w));
      await notify(
        c,
        members.map((m) => m.user_id),
        {
          title: `${l.name}: week ${w} is open`,
          body: w === l.weeks ? 'The last week of the season. Bowl your games!' : 'League night! Bowl your games this week.',
          url: '/#online',
          tag: `league-${l.id}`,
        },
      );
    });
  }
}
