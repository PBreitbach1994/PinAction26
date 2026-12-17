import { frameTotals, gameStats, isGameComplete, Match, type PlayerSetup, type ShotRecord } from '@pinaction/core';
import type { z } from 'zod';
import { transaction, type Db, type Pool } from './db';
import { onGameComplete } from './career';
import { onDuelGameComplete } from './duels';
import { onTournamentGameComplete } from './tournaments';
import type { addRollSchema, createGameSchema, listGamesSchema, preferencesSchema } from './schemas';

export { HttpError } from './errors';
import { HttpError } from './errors';

export interface User {
  id: string;
  email: string;
  displayName: string;
  preferences: z.infer<typeof preferencesSchema>;
  createdAt: string;
}

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  preferences: z.infer<typeof preferencesSchema>;
  created_at: Date;
}

const toUser = (r: UserRow): User => ({
  id: r.id,
  email: r.email,
  displayName: r.display_name,
  preferences: r.preferences,
  createdAt: r.created_at.toISOString(),
});

/** "pat.smith@x.com" -> "Pat Smith" (max 24 characters). */
export function defaultDisplayName(email: string): string {
  const local = email.split('@')[0] ?? 'Bowler';
  const words = local
    .split(/[._\-+]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1));
  return (words.join(' ') || 'Bowler').slice(0, 24);
}

/** Finds the user for an email, creating them on first sign-in. */
export async function upsertUser(db: Db, email: string): Promise<User> {
  const { rows } = await db.query<UserRow>(
    `insert into users (email, display_name) values ($1, $2)
     on conflict (email) do update set last_seen_at = now()
     returning id, email, display_name, preferences, created_at`,
    [email, defaultDisplayName(email)],
  );
  return toUser(rows[0]);
}

export async function updateUser(
  db: Db,
  userId: string,
  patch: { displayName?: string; preferences?: z.infer<typeof preferencesSchema> },
): Promise<User> {
  const { rows } = await db.query<UserRow>(
    `update users set
       display_name = coalesce($2, display_name),
       preferences = case when $3::jsonb is null then preferences else $3::jsonb end
     where id = $1
     returning id, email, display_name, preferences, created_at`,
    [userId, patch.displayName ?? null, patch.preferences ? JSON.stringify(patch.preferences) : null],
  );
  return toUser(rows[0]);
}

type CreateGame = z.infer<typeof createGameSchema>;

export async function createGame(pool: Pool, ownerId: string, input: CreateGame): Promise<string> {
  return transaction(pool, async (c) => {
    const { rows } = await c.query<{ id: string }>(`insert into games (owner_id, pattern_id) values ($1, $2) returning id`, [
      ownerId,
      input.patternId,
    ]);
    const id = rows[0].id;
    for (const [slot, p] of input.players.entries()) {
      await c.query(
        `insert into game_players (game_id, slot, user_id, name, style_id, hand, ball_id, bumpers)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, slot, p.isMe ? ownerId : null, p.name, p.styleId, p.hand, p.ballId, p.bumpers],
      );
    }
    return id;
  });
}

interface GameRow {
  id: string;
  pattern_id: string;
  status: 'in_progress' | 'complete' | 'abandoned';
  created_at: Date;
  completed_at: Date | null;
}

interface PlayerRow {
  slot: number;
  user_id: string | null;
  name: string;
  style_id: string;
  hand: 'right' | 'left';
  ball_id: string;
  bumpers: boolean;
  score: number | null;
}

const toSetup = (p: PlayerRow): PlayerSetup => ({ name: p.name, styleId: p.style_id, hand: p.hand, ballId: p.ball_id, bumpers: p.bumpers });

/**
 * Who is asking: the owner (may add balls), a participant (anyone bowling in
 * the game: may read it), or the server itself (live rooms, which check turns
 * and rules before writing).
 */
type Access = { owner: string } | { participant: string } | { trusted: true };

async function loadGame(db: Db, access: Access, gameId: string, lock = false) {
  const where =
    'owner' in access
      ? 'and owner_id = $2'
      : 'participant' in access
        ? 'and (owner_id = $2 or exists (select 1 from game_players gp where gp.game_id = games.id and gp.user_id = $2))'
        : '';
  const params = 'owner' in access ? [gameId, access.owner] : 'participant' in access ? [gameId, access.participant] : [gameId];
  const { rows } = await db.query<GameRow & { owner_id: string }>(
    `select id, owner_id, pattern_id, status, created_at, completed_at from games where id = $1 ${where} ${lock ? 'for update' : ''}`,
    params,
  );
  // Someone else's game looks the same as no game.
  if (!rows[0]) throw new HttpError(404, 'Game not found');
  const players = (
    await db.query<PlayerRow>(
      `select slot, user_id, name, style_id, hand, ball_id, bumpers, score from game_players where game_id = $1 order by slot`,
      [gameId],
    )
  ).rows;
  const rolls = (await db.query<{ record: ShotRecord }>(`select record from rolls where game_id = $1 order by seq`, [gameId])).rows.map(
    (r) => r.record,
  );
  return { game: rows[0], players, rolls };
}

export async function getGame(db: Db, userId: string, gameId: string) {
  const ownerId = userId;
  const { game, players, rolls } = await loadGame(db, { participant: userId }, gameId);
  const match = Match.restore(players.map(toSetup), game.pattern_id, rolls);
  return {
    id: game.id,
    patternId: game.pattern_id,
    status: game.status,
    createdAt: game.created_at.toISOString(),
    completedAt: game.completed_at?.toISOString() ?? null,
    players: players.map((p, i) => ({
      ...toSetup(p),
      slot: p.slot,
      isMe: p.user_id === ownerId,
      totals: frameTotals(match.players[i].game),
    })),
    rolls,
  };
}

type AddRoll = z.infer<typeof addRollSchema>;

/**
 * Adds a ball. The server rebuilds the match from the saved balls and runs
 * the new one through the same rules as the game, so impossible scores and
 * out-of-turn balls are rejected. Retrying a ball that was already saved is
 * harmless.
 */
export async function addRoll(pool: Pool, ownerId: string, gameId: string, input: AddRoll) {
  return addRollWithAccess(pool, { owner: ownerId }, gameId, input);
}

/** For the server's own use (live rooms), after it has checked the turn. */
export async function addRollTrusted(pool: Pool, gameId: string, input: AddRoll) {
  return addRollWithAccess(pool, { trusted: true }, gameId, input);
}

async function addRollWithAccess(pool: Pool, access: Access, gameId: string, input: AddRoll) {
  return transaction(pool, async (c) => {
    const { game, players, rolls } = await loadGame(c, access, gameId, true);
    const ownerId = game.owner_id;
    if (input.seq < rolls.length) {
      // jsonb reorders object keys, so compare both in one canonical form.
      if (JSON.stringify(normaliseRecord(rolls[input.seq])) === JSON.stringify(normaliseRecord(input.record)))
        return { duplicate: true, complete: game.status === 'complete' };
      throw new HttpError(409, `Ball ${input.seq} was already saved with a different result`);
    }
    if (input.seq > rolls.length) throw new HttpError(409, `Expected ball ${rolls.length}, got ${input.seq}`);
    if (game.status !== 'in_progress') throw new HttpError(409, `Game is ${game.status}`);

    const match = Match.restore(players.map(toSetup), game.pattern_id, rolls);
    const next = match.nextBall()!;
    const record = normaliseRecord(input.record);
    try {
      match.recordShotRecord(record);
    } catch (err) {
      throw new HttpError(422, (err as Error).message);
    }
    await c.query(`insert into rolls (game_id, seq, slot, frame, record, throw, analysis) values ($1, $2, $3, $4, $5, $6, $7)`, [
      gameId,
      input.seq,
      next.playerIndex,
      next.frameIndex,
      JSON.stringify(record),
      input.throw ? JSON.stringify(input.throw) : null,
      input.analysis ? JSON.stringify(input.analysis) : null,
    ]);
    const complete = match.isOver;
    if (complete) {
      await c.query(`update games set status = 'complete', completed_at = now(), updated_at = now() where id = $1`, [gameId]);
      for (const [slot, p] of match.players.entries()) {
        if (!isGameComplete(p.game)) continue;
        const s = gameStats(p.game);
        await c.query(
          `update game_players set score = $3, strikes = $4, spares = $5, opens = $6, splits = $7, splits_converted = $8, gutters = $9, first_balls = $10
           where game_id = $1 and slot = $2`,
          [gameId, slot, s.score, s.strikes, s.spares, s.opens, s.splits, s.splitsConverted, s.gutters, s.firstBalls],
        );
      }
      // Career games earn XP and may settle an event; duels may be decided.
      await onGameComplete(c, gameId, ownerId, gameStats(match.players[0].game));
      await onDuelGameComplete(c, gameId);
      await onTournamentGameComplete(c, gameId);
    } else {
      await c.query(`update games set updated_at = now() where id = $1`, [gameId]);
    }
    return { duplicate: false, complete, totals: match.players.map((p) => frameTotals(p.game)) };
  });
}

/** Stores records in a canonical key order so duplicate checks compare like with like. */
function normaliseRecord(r: ShotRecord): ShotRecord {
  return {
    standing: [...r.standing].sort((a, b) => a - b),
    placements: r.placements.map((p) => ({ num: p.num, x: p.x, z: p.z })),
    gutter: r.gutter,
    track: r.track.map((p) => ({ x: p.x, z: p.z })),
  };
}

export async function abandonGame(db: Db, ownerId: string, gameId: string) {
  const { rowCount } = await db.query(
    `update games set status = 'abandoned', updated_at = now() where id = $1 and owner_id = $2 and status = 'in_progress'`,
    [gameId, ownerId],
  );
  if (!rowCount) {
    const exists = await db.query(`select 1 from games where id = $1 and owner_id = $2`, [gameId, ownerId]);
    throw new HttpError(exists.rowCount ? 409 : 404, exists.rowCount ? 'Only a game in progress can be abandoned' : 'Game not found');
  }
}

export async function listGames(db: Db, ownerId: string, q: z.infer<typeof listGamesSchema>) {
  const { rows } = await db.query<GameRow & { players: { slot: number; name: string; score: number | null; isMe: boolean }[] }>(
    `select g.id, g.pattern_id, g.status, g.created_at, g.completed_at,
            json_agg(json_build_object('slot', p.slot, 'name', p.name, 'score', p.score, 'isMe', p.user_id = $1) order by p.slot) as players
       from games g join game_players p on p.game_id = g.id
      where (g.owner_id = $1 or exists (select 1 from game_players gp where gp.game_id = g.id and gp.user_id = $1))
        and ($2::text is null or g.status = $2)
        and ($3::timestamptz is null or g.created_at < $3)
      group by g.id
      order by g.created_at desc
      limit $4`,
    [ownerId, q.status ?? null, q.before ?? null, q.limit],
  );
  return rows.map((g) => ({
    id: g.id,
    patternId: g.pattern_id,
    status: g.status,
    createdAt: g.created_at.toISOString(),
    completedAt: g.completed_at?.toISOString() ?? null,
    players: g.players,
  }));
}

/** Career numbers for the signed-in bowler, from their completed games. */
export async function userStats(db: Db, userId: string) {
  const { rows } = await db.query<{
    games: string;
    total: string | null;
    high: number | null;
    low: number | null;
    strikes: string | null;
    spares: string | null;
    opens: string | null;
    splits: string | null;
    splits_converted: string | null;
    first_balls: string | null;
  }>(
    `select count(*) as games, sum(p.score) as total, max(p.score) as high, min(p.score) as low,
            sum(p.strikes) as strikes, sum(p.spares) as spares, sum(p.opens) as opens,
            sum(p.splits) as splits, sum(p.splits_converted) as splits_converted, sum(p.first_balls) as first_balls
       from game_players p join games g on g.id = p.game_id
      where p.user_id = $1 and g.status = 'complete' and p.score is not null`,
    [userId],
  );
  const r = rows[0];
  const games = Number(r.games);
  const n = (v: string | null) => Number(v ?? 0);
  const recent = (
    await db.query<{ score: number; completed_at: Date }>(
      `select p.score, g.completed_at from game_players p join games g on g.id = p.game_id
        where p.user_id = $1 and g.status = 'complete' and p.score is not null
        order by g.completed_at desc limit 10`,
      [userId],
    )
  ).rows.map((x) => ({ score: x.score, completedAt: x.completed_at.toISOString() }));
  return {
    games,
    average: games ? Math.floor(n(r.total) / games) : null,
    highGame: r.high,
    lowGame: r.low,
    strikes: n(r.strikes),
    spares: n(r.spares),
    opens: n(r.opens),
    splits: n(r.splits),
    splitsConverted: n(r.splits_converted),
    strikePct: n(r.first_balls) ? Math.round((n(r.strikes) / n(r.first_balls)) * 100) : null,
    recent,
  };
}
