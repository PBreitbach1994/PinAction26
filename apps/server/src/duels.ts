import type { Release } from '@pinaction/core';
import { getOilPattern, sharedConditions } from '@pinaction/core';
import { transaction, type Db, type Pool } from './db';
import { HttpError } from './errors';
import { setLanes } from './lanes';
import { notify } from './push';

/**
 * Duels: "bowl now, compare later". A challenger picks an opponent and a
 * pattern; each bowls one game whenever they like. You only see the other
 * score once your own game is finished, so nobody bowls knowing the target.
 */

/** People you can challenge: everyone else who has signed in and may still play. */
export async function players(db: Db, me: string, configAdmins: string[], playerList: boolean) {
  const { rows } = await db.query<{ id: string; name: string }>(
    `select u.id, u.display_name as name from users u
      where u.id <> $1
        and ($3::boolean = false or u.email = any($2) or exists (select 1 from allowed_emails a where a.email = u.email))
      order by lower(u.display_name)`,
    [me, configAdmins, playerList],
  );
  return rows;
}

export async function createDuel(db: Pool, me: string, opponentId: string, patternId: string): Promise<string> {
  if (opponentId === me) throw new HttpError(422, "You can't challenge yourself");
  if (getOilPattern(patternId).id !== patternId) throw new HttpError(400, 'Unknown pattern');
  const exists = await db.query('select 1 from users where id = $1', [opponentId]);
  if (!exists.rowCount) throw new HttpError(404, 'Player not found');
  return transaction(db, async (c) => {
    const { rows } = await c.query<{ id: string }>(
      `insert into duels (challenger_id, opponent_id, pattern_id) values ($1, $2, $3) returning id`,
      [me, opponentId, patternId],
    );
    const who = (await c.query<{ name: string }>(`select display_name as name from users where id = $1`, [me])).rows[0].name;
    await notify(c, [opponentId], {
      title: 'New duel',
      body: `${who} challenged you to a duel on ${getOilPattern(patternId).name}.`,
      url: '/#online',
      tag: `duel-${rows[0].id}`,
    });
    return rows[0].id;
  });
}

interface DuelRow {
  id: string;
  challenger_id: string;
  opponent_id: string;
  challenger_name: string;
  opponent_name: string;
  pattern_id: string;
  status: 'open' | 'complete' | 'declined';
  created_at: Date;
}

interface SideGame {
  owner_id: string;
  id: string;
  status: string;
  score: number | null;
}

/** My duels, newest first. The other side's score is hidden until I have bowled. */
export async function listDuels(db: Db, me: string) {
  const { rows } = await db.query<DuelRow>(
    `select d.id, d.challenger_id, d.opponent_id, c.display_name as challenger_name, o.display_name as opponent_name,
            d.pattern_id, d.status, d.created_at
       from duels d join users c on c.id = d.challenger_id join users o on o.id = d.opponent_id
      where d.challenger_id = $1 or d.opponent_id = $1
      order by d.created_at desc limit 50`,
    [me],
  );
  const ids = rows.map((r) => r.id);
  const games = ids.length
    ? (
        await db.query<SideGame & { duel_id: string }>(
          `select g.duel_id, g.owner_id, g.id, g.status, p.score from games g join game_players p on p.game_id = g.id and p.slot = 0
            where g.duel_id = any($1) and g.status <> 'abandoned'`,
          [ids],
        )
      ).rows
    : [];
  return rows.map((d) => {
    const mine = games.find((g) => g.duel_id === d.id && g.owner_id === me);
    const theirId = d.challenger_id === me ? d.opponent_id : d.challenger_id;
    const theirs = games.find((g) => g.duel_id === d.id && g.owner_id === theirId);
    const iFinished = mine?.status === 'complete';
    const theyFinished = theirs?.status === 'complete';
    const myScore = iFinished ? mine!.score : null;
    const theirScore = iFinished && theyFinished ? theirs!.score : null;
    return {
      id: d.id,
      patternId: d.pattern_id,
      status: d.status,
      createdAt: d.created_at.toISOString(),
      iChallenged: d.challenger_id === me,
      opponent: d.challenger_id === me ? d.opponent_name : d.challenger_name,
      me: { gameId: mine?.id ?? null, finished: iFinished, score: myScore },
      // Their game can be watched once both have finished (no peeking before you bowl).
      them: { started: !!theirs, finished: theyFinished, score: theirScore, gameId: theirScore != null ? theirs!.id : null },
      result:
        d.status === 'complete' && myScore != null && theirScore != null
          ? myScore > theirScore
            ? 'won'
            : myScore < theirScore
              ? 'lost'
              : 'tied'
          : null,
    };
  });
}

/** Starts (or returns) my game for a duel. */
export async function duelGame(
  pool: Pool,
  me: string,
  duelId: string,
  setup: { name: string; styleId: string; hand: string; ballId: string; release?: Release | null },
) {
  return transaction(pool, async (c) => {
    const { rows } = await c.query<DuelRow>(`select * from duels where id = $1 and (challenger_id = $2 or opponent_id = $2) for update`, [
      duelId,
      me,
    ]);
    const d = rows[0];
    if (!d) throw new HttpError(404, 'Duel not found');
    if (d.status !== 'open') throw new HttpError(409, `This duel is ${d.status}`);
    const existing = await c.query<{ id: string; status: string }>(
      `select id, status from games where duel_id = $1 and owner_id = $2 and status <> 'abandoned'`,
      [duelId, me],
    );
    if (existing.rows[0]) {
      if (existing.rows[0].status === 'complete') throw new HttpError(409, 'You have already bowled this duel');
      return existing.rows[0].id;
    }
    const g = await c.query<{ id: string }>(`insert into games (owner_id, pattern_id, duel_id) values ($1, $2, $3) returning id`, [
      me,
      d.pattern_id,
      duelId,
    ]);
    await c.query(
      `insert into game_players (game_id, slot, user_id, name, style_id, hand, ball_id, bumpers, release) values ($1, 0, $2, $3, $4, $5, $6, false, $7)`,
      [
        g.rows[0].id,
        me,
        setup.name.slice(0, 16),
        setup.styleId,
        setup.hand,
        setup.ballId,
        setup.release ? JSON.stringify(setup.release) : null,
      ],
    );
    await setLanes(c, g.rows[0].id, sharedConditions(`duel:${duelId}`, { headToHead: true }));
    return g.rows[0].id;
  });
}

export async function declineDuel(db: Db, me: string, duelId: string) {
  const { rowCount } = await db.query(
    `update duels set status = 'declined', completed_at = now()
      where id = $1 and opponent_id = $2 and status = 'open'
        and not exists (select 1 from games g where g.duel_id = duels.id and g.owner_id = $2 and g.status <> 'abandoned')`,
    [duelId, me],
  );
  if (!rowCount) throw new HttpError(409, 'Only an open duel you were challenged to, and have not bowled, can be declined');
}

/** Called when any game completes: a duel is decided once both games are done. */
export async function onDuelGameComplete(c: Db, gameId: string) {
  const { rows } = await c.query<{ duel_id: string | null }>('select duel_id from games where id = $1', [gameId]);
  const duelId = rows[0]?.duel_id;
  if (!duelId) return;
  const done = (
    await c.query<{ owner_id: string; name: string; score: number }>(
      `select g.owner_id, p.name, p.score from games g join game_players p on p.game_id = g.id and p.slot = 0
        where g.duel_id = $1 and g.status = 'complete' order by g.completed_at`,
      [duelId],
    )
  ).rows;
  const d = (
    await c.query<{ challenger_id: string; opponent_id: string }>(`select challenger_id, opponent_id from duels where id = $1`, [duelId])
  ).rows[0];
  const tag = `duel-${duelId}`;
  if (done.length === 1) {
    const other = done[0].owner_id === d.challenger_id ? d.opponent_id : d.challenger_id;
    await notify(c, [other], {
      title: 'Your turn in a duel',
      body: `${done[0].name} has bowled their game. Your turn!`,
      url: '/#online',
      tag,
    });
  }
  if (done.length >= 2) {
    const updated = await c.query(`update duels set status = 'complete', completed_at = now() where id = $1 and status = 'open'`, [duelId]);
    if (updated.rowCount) {
      const [a, b] = done;
      await notify(c, [a.owner_id], {
        title: 'Duel result',
        body: `${b.name} bowled ${b.score}; you bowled ${a.score}.`,
        url: '/#online',
        tag,
      });
    }
  }
}
