import type { Db } from './db';
import { HttpError } from './errors';

/** Who may play and who may manage the player list. */
export interface AccessPolicy {
  /** From ADMIN_EMAILS: always allowed, always admins, can't be removed in-game. */
  configAdmins: string[];
  /** When false, anyone who signs in may play. */
  playerList: boolean;
}

export interface Access {
  allowed: boolean;
  admin: boolean;
}

export async function accessFor(db: Db, policy: AccessPolicy, email: string): Promise<Access> {
  if (policy.configAdmins.includes(email)) return { allowed: true, admin: true };
  const { rows } = await db.query<{ is_admin: boolean }>('select is_admin from allowed_emails where email = $1', [email]);
  const row = rows[0];
  return { allowed: !policy.playerList || !!row, admin: !!row?.is_admin };
}

export interface Member {
  email: string;
  admin: boolean;
  /** Set from ADMIN_EMAILS on the server; can't be changed here. */
  fromConfig: boolean;
  note: string | null;
  addedAt: string | null;
  /** Their profile, once they have signed in. */
  displayName: string | null;
  lastSeenAt: string | null;
  games: number;
}

export async function listMembers(db: Db, policy: AccessPolicy): Promise<Member[]> {
  const { rows } = await db.query<{
    email: string;
    is_admin: boolean;
    note: string | null;
    created_at: Date | null;
    display_name: string | null;
    last_seen_at: Date | null;
    games: number;
  }>(
    `with emails as (
       select email from allowed_emails
       union select unnest($1::text[])
     )
     select e.email, coalesce(a.is_admin, false) as is_admin, a.note, a.created_at,
            u.display_name, u.last_seen_at,
            (select count(*)::int from games g where g.owner_id = u.id and g.status = 'complete') as games
       from emails e
       left join allowed_emails a on a.email = e.email
       left join users u on u.email = e.email
      order by e.email`,
    [policy.configAdmins],
  );
  return rows.map((r) => {
    const fromConfig = policy.configAdmins.includes(r.email);
    return {
      email: r.email,
      admin: fromConfig || r.is_admin,
      fromConfig,
      note: r.note,
      addedAt: r.created_at?.toISOString() ?? null,
      displayName: r.display_name,
      lastSeenAt: r.last_seen_at?.toISOString() ?? null,
      games: r.games,
    };
  });
}

/** Adds emails to the list (already-listed ones are left as they are). Returns how many were new. */
export async function addMembers(db: Db, emails: string[], opts: { admin: boolean; note?: string; addedBy: string }): Promise<number> {
  const unique = [...new Set(emails.map((e) => e.trim().toLowerCase()))];
  const { rowCount } = await db.query(
    `insert into allowed_emails (email, is_admin, note, added_by)
     select unnest($1::text[]), $2, $3, $4
     on conflict (email) do nothing`,
    [unique, opts.admin, opts.note ?? null, opts.addedBy],
  );
  return rowCount ?? 0;
}

/** Counts admins who could still manage the list (in-game admins plus config admins). */
async function adminCount(db: Db, policy: AccessPolicy): Promise<number> {
  const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from allowed_emails where is_admin and not (email = any($1))`, [
    policy.configAdmins,
  ]);
  return rows[0].n + policy.configAdmins.length;
}

export async function setAdmin(db: Db, policy: AccessPolicy, email: string, admin: boolean) {
  if (policy.configAdmins.includes(email)) throw new HttpError(409, 'This admin is set in the server configuration (ADMIN_EMAILS)');
  if (!admin && (await adminCount(db, policy)) <= 1) throw new HttpError(409, 'There must always be at least one admin');
  const { rowCount } = await db.query('update allowed_emails set is_admin = $2 where email = $1', [email, admin]);
  if (!rowCount) throw new HttpError(404, 'Not on the player list');
}

export async function removeMember(db: Db, policy: AccessPolicy, email: string) {
  if (policy.configAdmins.includes(email)) throw new HttpError(409, 'This admin is set in the server configuration (ADMIN_EMAILS)');
  const { rows } = await db.query<{ is_admin: boolean }>('select is_admin from allowed_emails where email = $1', [email]);
  if (!rows[0]) throw new HttpError(404, 'Not on the player list');
  if (rows[0].is_admin && (await adminCount(db, policy)) <= 1) throw new HttpError(409, 'There must always be at least one admin');
  // Their profile and games are kept; they just can't sign in to play.
  await db.query('delete from allowed_emails where email = $1', [email]);
}
