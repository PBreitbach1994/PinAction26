import {
  frameTotals,
  gameStats,
  implausibleThrow,
  isGameComplete,
  Match,
  type LanePrep,
  type PlayerSetup,
  type Release,
  type ShotRecord,
} from '@pinaction/core';
import type { Replayer } from './replayer';
import type { z } from 'zod';
import { transaction, type Db, type Pool } from './db';
import { accrueWear, arsenal, contractAllows, onGameComplete } from './career';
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
    const { rows } = await c.query<{ id: string }>(
      `insert into games (owner_id, pattern_id, lane, pair) values ($1, $2, $3, $4) returning id`,
      [ownerId, input.patternId, input.lane, input.pair],
    );
    const id = rows[0].id;
    for (const [slot, p] of input.players.entries()) {
      await c.query(
        `insert into game_players (game_id, slot, user_id, name, style_id, hand, ball_id, bumpers, release)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [id, slot, p.isMe ? ownerId : null, p.name, p.styleId, p.hand, p.ballId, p.bumpers, p.release ? JSON.stringify(p.release) : null],
      );
    }
    return id;
  });
}

interface GameRow {
  id: string;
  pattern_id: string;
  lane: number;
  pair: boolean;
  prep: LanePrep | null;
  career_entry_id: string | null;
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
  release: Release | null;
  score: number | null;
}

const toSetup = (p: PlayerRow): PlayerSetup => ({
  name: p.name,
  styleId: p.style_id,
  hand: p.hand,
  ballId: p.ball_id,
  bumpers: p.bumpers,
  ...(p.release ? { release: p.release } : {}),
});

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
    `select id, owner_id, pattern_id, lane, pair, prep, career_entry_id, status, created_at, completed_at from games where id = $1 ${where} ${lock ? 'for update' : ''}`,
    params,
  );
  // Someone else's game looks the same as no game.
  if (!rows[0]) throw new HttpError(404, 'Game not found');
  const players = (
    await db.query<PlayerRow>(
      `select slot, user_id, name, style_id, hand, ball_id, bumpers, release, score from game_players where game_id = $1 order by slot`,
      [gameId],
    )
  ).rows;
  const saved = (
    await db.query<{ record: ShotRecord; throw: unknown }>(`select record, throw from rolls where game_id = $1 order by seq`, [gameId])
  ).rows;
  return { game: rows[0], players, rolls: saved.map((r) => r.record), throws: saved.map((r) => r.throw) };
}

export async function getGame(db: Db, userId: string, gameId: string) {
  const ownerId = userId;
  const { game, players, rolls } = await loadGame(db, { participant: userId }, gameId);
  const match = Match.restore(players.map(toSetup), game.pattern_id, rolls, { pair: game.pair, prep: game.prep });
  return {
    id: game.id,
    patternId: game.pattern_id,
    lane: game.lane,
    pair: game.pair,
    prep: game.prep,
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
export async function addRoll(pool: Pool, ownerId: string, gameId: string, input: AddRoll, replayer?: Replayer) {
  return addRollWithAccess(pool, { owner: ownerId }, gameId, input, replayer);
}

/** For the server's own use (live rooms), after it has checked the turn. */
export async function addRollTrusted(pool: Pool, gameId: string, input: AddRoll, replayer?: Replayer) {
  return addRollWithAccess(pool, { trusted: true }, gameId, input, replayer);
}

/** JSON with sorted keys, so objects compare equal whatever order jsonb stored them in. */
function canonical(v: unknown): string {
  return JSON.stringify(v, (_k, val) =>
    val && typeof val === 'object' && !Array.isArray(val)
      ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b)))
      : val,
  );
}

/**
 * Saves a ball. The server rebuilds the match from the saved balls and runs
 * the new one through the same rules as the game.
 *
 * With the throw (every current client sends it) the server also replays the
 * ball's physics itself and keeps its own result: the device's result is
 * only a prediction. They agree (the simulation is deterministic); if they
 * ever don't, the reply carries the server's record and the device corrects
 * itself. Throws the bowler's style couldn't produce are refused.
 *
 * Retrying a ball that was already saved is harmless.
 */
async function addRollWithAccess(pool: Pool, access: Access, gameId: string, input: AddRoll, replayer?: Replayer) {
  // The physics check takes a fraction of a second (more on a small machine).
  // Run it before taking the game's lock, so saving holds the database for
  // milliseconds, not the whole replay. Balls are saved strictly in order, so
  // if the game still has the same number of balls once locked, the replay
  // is still the right one; otherwise it is done again under the lock.
  let replayed: { forBalls: number; record: ShotRecord } | null = null;
  if (input.throw && replayer) {
    const pre = await loadGame(pool, access, gameId, false);
    if (pre.game.status === 'in_progress' && input.seq === pre.rolls.length) {
      const setups = pre.players.map(toSetup);
      const next = Match.restore(setups, pre.game.pattern_id, pre.rolls, { pair: pre.game.pair, prep: pre.game.prep }).nextBall();
      if (next) {
        const why = implausibleThrow(input.throw, setups[next.playerIndex], { career: !!pre.game.career_entry_id });
        if (why) throw new HttpError(422, `Throw refused: ${why}`);
        const record = await replayer.replay({
          setups,
          patternId: pre.game.pattern_id,
          records: pre.rolls,
          lane: pre.game.lane,
          pair: pre.game.pair,
          prep: pre.game.prep,
          throw: input.throw,
        });
        replayed = { forBalls: pre.rolls.length, record: normaliseRecord(record) };
      }
    }
  }
  return transaction(pool, async (c) => {
    const { game, players, rolls, throws } = await loadGame(c, access, gameId, true);
    const ownerId = game.owner_id;
    if (input.seq < rolls.length) {
      const same =
        canonical(normaliseRecord(rolls[input.seq])) === canonical(normaliseRecord(input.record)) ||
        (input.throw !== undefined && throws[input.seq] !== null && canonical(throws[input.seq]) === canonical(input.throw));
      if (same)
        return { duplicate: true, complete: game.status === 'complete', verified: false, corrected: false, record: rolls[input.seq] };
      throw new HttpError(409, `Ball ${input.seq} was already saved with a different result`);
    }
    if (input.seq > rolls.length) throw new HttpError(409, `Expected ball ${rolls.length}, got ${input.seq}`);
    if (game.status !== 'in_progress') throw new HttpError(409, `Game is ${game.status}`);

    const setups = players.map(toSetup);
    const match = Match.restore(setups, game.pattern_id, rolls, { pair: game.pair, prep: game.prep });
    const next = match.nextBall()!;
    const deviceRecord = normaliseRecord(input.record);
    let record = deviceRecord;
    let verified = false;
    if (input.throw && replayer) {
      const why = implausibleThrow(input.throw, setups[next.playerIndex], { career: !!game.career_entry_id });
      if (why) throw new HttpError(422, `Throw refused: ${why}`);
      // A career bowler throws only balls they own, as drilled and surfaced.
      if (game.career_entry_id) {
        const eq = input.throw.equipment ?? {};
        // As drilled; its surface and soak no better than the ball's state now
        // (within what it was since its last resurface, in case another game
        // with the same ball finished in between).
        const owns = (await arsenal(c, ownerId)).some(
          (b) =>
            b.ballId === input.throw!.ballId &&
            canonical(b.layout) === canonical(eq.layout) &&
            eq.grit !== undefined &&
            eq.grit >= Math.min(b.grit, b.wornGrit) &&
            eq.grit <= Math.max(b.grit, b.wornGrit) &&
            (eq.soak ?? 0) >= 0 &&
            (eq.soak ?? 0) <= b.soak + 1e-9,
        );
        if (!owns) throw new HttpError(422, 'Throw refused: that ball (with that layout and surface) is not in your arsenal');
        const contract = await contractAllows(c, ownerId, input.throw.ballId);
        if (contract) throw new HttpError(422, `Throw refused: ${contract}`);
      }
      record =
        replayed && replayed.forBalls === rolls.length
          ? replayed.record
          : normaliseRecord(
              await replayer.replay({
                setups,
                patternId: game.pattern_id,
                records: rolls,
                lane: game.lane,
                pair: game.pair,
                prep: game.prep,
                throw: input.throw,
              }),
            );
      verified = true;
    }
    const corrected = verified && canonical(record) !== canonical(deviceRecord);
    try {
      match.recordShotRecord(record);
    } catch (err) {
      throw new HttpError(422, (err as Error).message);
    }
    await c.query(
      `insert into rolls (game_id, seq, slot, frame, record, throw, analysis, verified, device_record) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        gameId,
        input.seq,
        next.playerIndex,
        next.frameIndex,
        JSON.stringify(record),
        input.throw ? JSON.stringify(input.throw) : null,
        input.analysis ? JSON.stringify(input.analysis) : null,
        verified,
        corrected ? JSON.stringify(deviceRecord) : null,
      ],
    );
    if (corrected)
      console.warn(`Ball ${input.seq} of game ${gameId}: the device's result differed from the server's replay; kept the server's.`);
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
      await accrueWear(c, gameId);
      await onDuelGameComplete(c, gameId);
      await onTournamentGameComplete(c, gameId);
    } else {
      await c.query(`update games set updated_at = now() where id = $1`, [gameId]);
    }
    return {
      duplicate: false,
      complete,
      verified,
      corrected,
      /** The ball as saved: the server's replay when it ran. */
      record,
      totals: match.players.map((p) => frameTotals(p.game)),
    };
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

/**
 * Everything needed to watch a game again: its players, lane and every ball
 * with the throw that made it. The simulation is deterministic, so the
 * viewer's device re-rolls each ball from its throw. Any signed-in player
 * may watch any game (replays are for sharing).
 */
export async function getReplay(db: Db, gameId: string, me?: string) {
  const { rows } = await db.query<GameRow>(
    `select id, owner_id, pattern_id, lane, pair, prep, career_entry_id, status, created_at, completed_at from games where id = $1`,
    [gameId],
  );
  const game = rows[0];
  if (!game) throw new HttpError(404, 'Game not found');
  const players = (
    await db.query<PlayerRow>(
      `select slot, user_id, name, style_id, hand, ball_id, bumpers, release, score from game_players where game_id = $1 order by slot`,
      [gameId],
    )
  ).rows;
  const balls = (
    await db.query<{ seq: number; slot: number; record: ShotRecord; throw: unknown; analysis: unknown }>(
      `select seq, slot, record, throw, analysis from rolls where game_id = $1 order by seq`,
      [gameId],
    )
  ).rows;
  return {
    id: game.id,
    patternId: game.pattern_id,
    lane: game.lane,
    pair: game.pair,
    prep: game.prep,
    status: game.status,
    createdAt: game.created_at.toISOString(),
    players: players.map((p) => ({ ...toSetup(p), slot: p.slot, score: p.score, isMe: !!me && p.user_id === me })),
    completedAt: game.completed_at?.toISOString() ?? null,
    balls: balls.map((b) => ({ seq: b.seq, seat: b.slot, record: b.record, throw: b.throw, analysis: b.analysis })),
  };
}
