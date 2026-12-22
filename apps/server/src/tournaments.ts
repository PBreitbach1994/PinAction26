import type { Release } from '@pinaction/core';
import {
  firstRound,
  getOilPattern,
  handicap,
  matchWinner,
  roundCount,
  roundName,
  sharedConditions,
  stepladder,
  stepladderRoundName,
} from '@pinaction/core';
import { transaction, type Db, type Pool } from './db';
import { HttpError } from './errors';
import { setLanes } from './lanes';
import { notify } from './push';

/**
 * Tournaments come in two formats.
 *
 * Stepladder: everyone bowls one qualifying game (round 0); when all are in
 * (or the organiser closes qualifying) the top five by score bowl a
 * stepladder final: 5th v 4th, the winner v 3rd, then 2nd, then the title
 * match against the top qualifier.
 *
 * Bracket: single-elimination. Entrants register; the creator starts it,
 * which seeds everyone by average (best first) and builds the bracket, with
 * byes for the top seeds. Each match is head-to-head, bowled in your own
 * time; when both games are done the winner moves on. With handicap on, each
 * game counts 90% of the difference from 220 at the time the event started.
 */

export const HANDICAP_BASE = 220;
export const HANDICAP_PCT = 90;

export async function createTournament(
  db: Db,
  me: string,
  input: { name: string; patternId: string; handicap: boolean; format?: 'bracket' | 'stepladder' },
) {
  if (getOilPattern(input.patternId).id !== input.patternId) throw new HttpError(400, 'Unknown pattern');
  const { rows } = await db.query<{ id: string }>(
    `insert into tournaments (name, created_by, pattern_id, handicap, format) values ($1, $2, $3, $4, $5) returning id`,
    [input.name, me, input.patternId, input.handicap, input.format ?? 'bracket'],
  );
  await db.query(`insert into tournament_entrants (tournament_id, user_id) values ($1, $2)`, [rows[0].id, me]);
  return rows[0].id;
}

export async function listTournaments(db: Db, me: string) {
  const { rows } = await db.query<{
    id: string;
    name: string;
    pattern_id: string;
    handicap: boolean;
    format: string;
    status: string;
    entrants: number;
    joined: boolean;
    champion: string | null;
  }>(
    `select t.id, t.name, t.pattern_id, t.handicap, t.format, t.status,
            (select count(*)::int from tournament_entrants e where e.tournament_id = t.id) as entrants,
            exists (select 1 from tournament_entrants e where e.tournament_id = t.id and e.user_id = $1) as joined,
            (select display_name from users where id = t.champion_id) as champion
       from tournaments t order by t.created_at desc limit 50`,
    [me],
  );
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    patternId: t.pattern_id,
    handicap: t.handicap,
    format: t.format,
    status: t.status,
    entrants: t.entrants,
    joined: t.joined,
    champion: t.champion,
  }));
}

export async function joinTournament(db: Db, me: string, id: string) {
  const { rowCount } = await db.query(
    `insert into tournament_entrants (tournament_id, user_id)
     select $1, $2 where exists (select 1 from tournaments where id = $1 and status = 'registration')
     on conflict do nothing`,
    [id, me],
  );
  if (!rowCount) {
    const t = await db.query(`select status from tournaments where id = $1`, [id]);
    if (!t.rowCount) throw new HttpError(404, 'Tournament not found');
    if ((t.rows[0] as { status: string }).status !== 'registration') throw new HttpError(409, 'Registration is closed');
  }
}

/** Dropping out is only possible while sign-up is open. */
export async function leaveTournament(db: Db, me: string, id: string) {
  const t = (await db.query<{ status: string }>(`select status from tournaments where id = $1`, [id])).rows[0];
  if (!t) throw new HttpError(404, 'Tournament not found');
  if (t.status !== 'registration') throw new HttpError(409, 'The tournament has started; ask the organiser for a walkover instead');
  await db.query(`delete from tournament_entrants where tournament_id = $1 and user_id = $2`, [id, me]);
}

async function requireOrganiser(db: Db, me: string, id: string, admin: boolean) {
  const t = (await db.query<{ created_by: string; status: string }>(`select created_by, status from tournaments where id = $1`, [id]))
    .rows[0];
  if (!t) throw new HttpError(404, 'Tournament not found');
  if (t.created_by !== me && !admin) throw new HttpError(403, 'Only the organiser can do that');
  return t;
}

/** The organiser (or an admin) can delete a tournament. Its games stay in everyone's history. */
export async function deleteTournament(db: Db, me: string, id: string, admin: boolean) {
  await requireOrganiser(db, me, id, admin);
  await db.query(`delete from tournaments where id = $1`, [id]);
}

/**
 * The organiser decides a match that has stalled (someone never bowled):
 * the chosen side goes through as if they had won.
 */
export async function awardWalkover(pool: Pool, me: string, id: string, matchId: string, winner: 1 | 2, admin: boolean) {
  return transaction(pool, async (c) => {
    await requireOrganiser(c, me, id, admin);
    const m = (await c.query<MatchRow>(`select * from tournament_matches where id = $1 and tournament_id = $2 for update`, [matchId, id]))
      .rows[0];
    if (!m) throw new HttpError(404, 'Match not found');
    if (m.winner) throw new HttpError(409, 'This match is already decided');
    if (!m.player1 || !m.player2) throw new HttpError(409, 'Both bowlers must be known first');
    const rounds = Number(
      (await c.query<{ r: number }>(`select max(round)::int as r from tournament_matches where tournament_id = $1`, [id])).rows[0].r,
    );
    await advance(c, id, m.round, m.position, winner === 1 ? m.player1 : m.player2, rounds);
  });
}

/** Seeds the entrants and builds the bracket. */
export async function startTournament(pool: Pool, me: string, id: string) {
  return transaction(pool, async (c) => {
    const t = (
      await c.query<{ created_by: string; status: string; format: string }>(
        `select created_by, status, format from tournaments where id = $1 for update`,
        [id],
      )
    ).rows[0];
    if (!t) throw new HttpError(404, 'Tournament not found');
    if (t.created_by !== me) throw new HttpError(403, 'Only the organiser can start it');
    if (t.status !== 'registration') throw new HttpError(409, 'Already started');
    const entrants = (
      await c.query<{ user_id: string; avg: number | null }>(
        `select e.user_id, (select floor(avg(p.score))::int from game_players p join games g on g.id = p.game_id
                             where p.user_id = e.user_id and g.status = 'complete' and p.score is not null) as avg
           from tournament_entrants e where e.tournament_id = $1 order by e.joined_at, e.user_id`,
        [id],
      )
    ).rows;
    if (entrants.length < 2) throw new HttpError(409, 'Wait for at least two bowlers');
    // Best average first; bowlers with no average last.
    const seeded = [...entrants].sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1));
    for (const [i, e] of seeded.entries()) {
      await c.query(`update tournament_entrants set seed = $3, average_at_start = $4 where tournament_id = $1 and user_id = $2`, [
        id,
        e.user_id,
        i + 1,
        e.avg,
      ]);
    }
    if (t.format === 'stepladder') {
      // Everyone bowls a qualifying game first.
      for (const [i, e] of seeded.entries())
        await c.query(`insert into tournament_matches (tournament_id, round, position, player1) values ($1, 0, $2, $3)`, [
          id,
          i,
          e.user_id,
        ]);
      await c.query(`update tournaments set status = 'running' where id = $1`, [id]);
      await notify(
        c,
        seeded.map((e) => e.user_id),
        {
          title: `${await nameOf(c, id)} has started`,
          body: 'Bowl your qualifying game: the top five make the stepladder final.',
          url: '/#online',
          tag: `t-${id}`,
        },
      );
      return;
    }
    const rounds = roundCount(seeded.length);
    for (let r = 1; r <= rounds; r++) {
      for (let p = 0; p < 2 ** (rounds - r); p++) {
        await c.query(`insert into tournament_matches (tournament_id, round, position) values ($1, $2, $3)`, [id, r, p]);
      }
    }
    const pairs = firstRound(seeded.map((e) => e.user_id));
    for (const [p, [a, b]] of pairs.entries()) {
      await c.query(`update tournament_matches set player1 = $4, player2 = $5 where tournament_id = $1 and round = $2 and position = $3`, [
        id,
        1,
        p,
        a,
        b,
      ]);
    }
    await c.query(`update tournaments set status = 'running' where id = $1`, [id]);
    // Byes go straight through.
    for (const [p, [a, b]] of pairs.entries()) if (!a || !b) await advance(c, id, 1, p, (a ?? b)!, rounds);
    const title = await nameOf(c, id);
    for (const [a, b] of pairs) if (a && b) await announceMatch(c, id, title, a, b);
  });
}

/** Records a match winner and moves them into the next round (or crowns them). */
async function advance(c: Db, id: string, round: number, position: number, winner: string, rounds: number) {
  await c.query(`update tournament_matches set winner = $4 where tournament_id = $1 and round = $2 and position = $3`, [
    id,
    round,
    position,
    winner,
  ]);
  if (round === rounds) {
    await c.query(`update tournaments set status = 'finished', champion_id = $2 where id = $1`, [id, winner]);
    const entrants = (await c.query<{ user_id: string }>(`select user_id from tournament_entrants where tournament_id = $1`, [id])).rows;
    const champ = (await c.query<{ name: string }>(`select display_name as name from users where id = $1`, [winner])).rows[0]?.name;
    await notify(
      c,
      entrants.map((e) => e.user_id),
      { title: `${await nameOf(c, id)}: we have a champion`, body: `🏆 ${champ} won!`, url: '/#online', tag: `t-${id}` },
    );
    return;
  }
  const col = position % 2 === 0 ? 'player1' : 'player2';
  const next = (
    await c.query<{ player1: string | null; player2: string | null; winner: string | null }>(
      `update tournament_matches set ${col} = $4 where tournament_id = $1 and round = $2 and position = $3 returning player1, player2, winner`,
      [id, round + 1, Math.floor(position / 2), winner],
    )
  ).rows[0];
  // The next match is set: tell both bowlers.
  if (next?.player1 && next.player2 && !next.winner) await announceMatch(c, id, await nameOf(c, id), next.player1, next.player2);
}

async function nameOf(c: Db, id: string): Promise<string> {
  return (await c.query<{ name: string }>(`select name from tournaments where id = $1`, [id])).rows[0]?.name ?? 'Tournament';
}

/** Tells both bowlers their match is ready. */
async function announceMatch(c: Db, id: string, title: string, a: string, b: string) {
  const names = new Map(
    (await c.query<{ id: string; name: string }>(`select id, display_name as name from users where id = any($1)`, [[a, b]])).rows.map(
      (r) => [r.id, r.name],
    ),
  );
  for (const [me, them] of [
    [a, b],
    [b, a],
  ])
    await notify(c, [me], {
      title: `${title}: your match is ready`,
      body: `You v ${names.get(them) ?? 'your opponent'}. Bowl it when you like.`,
      url: '/#online',
      tag: `t-${id}`,
    });
}

interface MatchRow {
  id: string;
  tournament_id: string;
  round: number;
  position: number;
  player1: string | null;
  player2: string | null;
  winner: string | null;
}

/**
 * Where a match is bowled. Both bowlers get the same pair in the same state.
 * A bracket moves everyone to another pair each round, onto oil worn by the
 * rounds before; a stepladder final stays on one pair, just the two of them,
 * and each match wears it further.
 */
function matchConditions(m: MatchRow, format: string) {
  if (m.round > 0 && format === 'stepladder')
    return sharedConditions(`tournament:${m.tournament_id}:final`, { headToHead: true, gamesBefore: m.round - 1 });
  return sharedConditions(`tournament:${m.tournament_id}:${m.round}`, { gamesBefore: Math.max(0, m.round - 1) });
}

/** Starts (or returns) my game in my current match. */
export async function matchGame(
  pool: Pool,
  me: string,
  matchId: string,
  setup: { name: string; styleId: string; hand: string; ballId: string; release?: Release | null },
) {
  return transaction(pool, async (c) => {
    const m = (await c.query<MatchRow>(`select * from tournament_matches where id = $1 for update`, [matchId])).rows[0];
    if (!m || (m.player1 !== me && m.player2 !== me)) throw new HttpError(404, 'Match not found');
    if (m.round > 0 && (!m.player1 || !m.player2)) throw new HttpError(409, 'Your opponent is not decided yet');
    if (m.winner) throw new HttpError(409, 'This match is over');
    const existing = (
      await c.query<{ id: string; status: string }>(
        `select id, status from games where tournament_match_id = $1 and owner_id = $2 and status <> 'abandoned'`,
        [matchId, me],
      )
    ).rows[0];
    if (existing) {
      if (existing.status === 'complete') throw new HttpError(409, 'You have bowled this match');
      return existing.id;
    }
    const t = (
      await c.query<{ pattern_id: string; format: string }>(`select pattern_id, format from tournaments where id = $1`, [m.tournament_id])
    ).rows[0];
    const g = await c.query<{ id: string }>(
      `insert into games (owner_id, pattern_id, tournament_match_id) values ($1, $2, $3) returning id`,
      [me, t.pattern_id, matchId],
    );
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
    await setLanes(c, g.rows[0].id, matchConditions(m, t.format));
    return g.rows[0].id;
  });
}

/** Called when any game completes: decides its tournament match once both games are in. */
export async function onTournamentGameComplete(c: Db, gameId: string) {
  const { rows } = await c.query<{ tournament_match_id: string | null }>('select tournament_match_id from games where id = $1', [gameId]);
  const matchId = rows[0]?.tournament_match_id;
  if (!matchId) return;
  const m = (await c.query<MatchRow>(`select * from tournament_matches where id = $1 for update`, [matchId])).rows[0];
  if (!m) return; // a qualifying slot removed when qualifying closed
  if (m.round === 0) {
    // A qualifying game: done. Once everyone has bowled, build the final.
    if (m.winner) return;
    await c.query(`update tournament_matches set winner = player1 where id = $1`, [m.id]);
    const left = await c.query(`select 1 from tournament_matches where tournament_id = $1 and round = 0 and winner is null`, [
      m.tournament_id,
    ]);
    if (!left.rowCount) await buildStepladder(c, m.tournament_id);
    return;
  }
  if (m.winner || !m.player1 || !m.player2) return;
  const games = (
    await c.query<{ owner_id: string; score: number }>(
      `select g.owner_id, p.score from games g join game_players p on p.game_id = g.id and p.slot = 0
        where g.tournament_match_id = $1 and g.status = 'complete'`,
      [matchId],
    )
  ).rows;
  const s1 = games.find((g) => g.owner_id === m.player1);
  const s2 = games.find((g) => g.owner_id === m.player2);
  if (!s1 || !s2) return;
  const t = (await c.query<{ handicap: boolean }>(`select handicap from tournaments where id = $1`, [m.tournament_id])).rows[0];
  const info = (
    await c.query<{ user_id: string; seed: number; average_at_start: number | null }>(
      `select user_id, seed, average_at_start from tournament_entrants where tournament_id = $1 and user_id = any($2)`,
      [m.tournament_id, [m.player1, m.player2]],
    )
  ).rows;
  const side = (user: string, score: number) => {
    const e = info.find((x) => x.user_id === user)!;
    return { score: score + (t.handicap ? handicap(e.average_at_start, HANDICAP_BASE, HANDICAP_PCT) : 0), seed: e.seed };
  };
  const w = matchWinner(side(m.player1, s1.score), side(m.player2, s2.score));
  const rounds = Number(
    (await c.query<{ r: number }>(`select max(round)::int as r from tournament_matches where tournament_id = $1`, [m.tournament_id]))
      .rows[0].r,
  );
  await advance(c, m.tournament_id, m.round, m.position, w === 'a' ? m.player1 : m.player2, rounds);
}

/** Qualifying scores (with handicap if on), best first; ties go to the higher seed. */
async function qualifyingScores(c: Db, id: string) {
  const t = (await c.query<{ handicap: boolean }>(`select handicap from tournaments where id = $1`, [id])).rows[0];
  const rows = (
    await c.query<{ user_id: string; score: number; seed: number; average_at_start: number | null; game_id: string }>(
      `select m.player1 as user_id, p.score, e.seed, e.average_at_start, g.id as game_id
         from tournament_matches m
         join games g on g.tournament_match_id = m.id and g.owner_id = m.player1 and g.status = 'complete'
         join game_players p on p.game_id = g.id and p.slot = 0
         join tournament_entrants e on e.tournament_id = m.tournament_id and e.user_id = m.player1
        where m.tournament_id = $1 and m.round = 0`,
      [id],
    )
  ).rows;
  return rows
    .map((r) => ({
      userId: r.user_id,
      gameId: r.game_id,
      scratch: r.score,
      score: r.score + (t.handicap ? handicap(r.average_at_start, HANDICAP_BASE, HANDICAP_PCT) : 0),
      seed: r.seed,
    }))
    .sort((a, b) => b.score - a.score || a.seed - b.seed);
}

/** Qualifying is over: the top five make the stepladder (unfinished qualifying slots are removed). */
async function buildStepladder(c: Db, id: string) {
  const built = await c.query(`select 1 from tournament_matches where tournament_id = $1 and round > 0`, [id]);
  if (built.rowCount) return;
  await c.query(`delete from tournament_matches where tournament_id = $1 and round = 0 and winner is null`, [id]);
  const order = (await qualifyingScores(c, id)).map((q) => q.userId);
  const ladder = stepladder(order);
  if (!ladder.length) {
    await c.query(`update tournaments set status = 'finished', champion_id = $2 where id = $1`, [id, order[0] ?? null]);
    return;
  }
  for (const m of ladder)
    await c.query(`insert into tournament_matches (tournament_id, round, position, player1, player2) values ($1, $2, 0, $3, $4)`, [
      id,
      m.round,
      m.player1,
      m.player2,
    ]);
  const title = await nameOf(c, id);
  await notify(c, order.slice(0, ladder.length + 1), {
    title: `${title}: you made the final!`,
    body: 'The stepladder final is set.',
    url: '/#online',
    tag: `t-${id}`,
  });
  await announceMatch(c, id, title, ladder[0].player1!, ladder[0].player2);
}

/** The organiser ends stepladder qualifying early: whoever has bowled goes on (top five to the final). */
export async function closeQualifying(pool: Pool, me: string, id: string, admin: boolean) {
  return transaction(pool, async (c) => {
    const t = await requireOrganiser(c, me, id, admin);
    const f = (await c.query<{ format: string }>(`select format from tournaments where id = $1 for update`, [id])).rows[0];
    if (f.format !== 'stepladder' || t.status !== 'running') throw new HttpError(409, 'There is no qualifying to close');
    const built = await c.query(`select 1 from tournament_matches where tournament_id = $1 and round > 0`, [id]);
    if (built.rowCount) throw new HttpError(409, 'Qualifying is already over');
    await buildStepladder(c, id);
  });
}

/** The bracket, with names and scores. */
export async function tournamentDetail(db: Db, me: string, id: string, admin = false) {
  const t = (
    await db.query<{
      id: string;
      name: string;
      pattern_id: string;
      handicap: boolean;
      format: 'bracket' | 'stepladder';
      status: string;
      created_by: string;
      champion_id: string | null;
    }>(`select id, name, pattern_id, handicap, format, status, created_by, champion_id from tournaments where id = $1`, [id])
  ).rows[0];
  if (!t) throw new HttpError(404, 'Tournament not found');
  const entrants = (
    await db.query<{ user_id: string; name: string; seed: number | null; average_at_start: number | null }>(
      `select e.user_id, u.display_name as name, e.seed, e.average_at_start from tournament_entrants e join users u on u.id = e.user_id
        where e.tournament_id = $1 order by e.seed nulls last, e.joined_at`,
      [id],
    )
  ).rows;
  const name = (u: string | null) => (u ? (entrants.find((e) => e.user_id === u)?.name ?? '?') : null);
  const matches = (await db.query<MatchRow>(`select * from tournament_matches where tournament_id = $1 order by round, position`, [id]))
    .rows;
  const games = (
    await db.query<{ id: string; match: string; owner_id: string; status: string; score: number | null }>(
      `select g.id, g.tournament_match_id as match, g.owner_id, g.status, p.score from games g join game_players p on p.game_id = g.id and p.slot = 0
        join tournament_matches m on m.id = g.tournament_match_id where m.tournament_id = $1 and g.status <> 'abandoned'`,
      [id],
    )
  ).rows;
  const rounds = matches.length ? Math.max(...matches.map((m) => m.round)) : 0;
  const hdcpOf = (user: string | null) => {
    const e = entrants.find((x) => x.user_id === user);
    return t.handicap && e ? handicap(e.average_at_start, HANDICAP_BASE, HANDICAP_PCT) : 0;
  };
  const scoreOf = (match: string, user: string | null) => {
    const g = games.find((x) => x.match === match && x.owner_id === user);
    return g?.status === 'complete' ? g.score : null;
  };
  const gameOf = (match: string, user: string | null) => {
    const g = games.find((x) => x.match === match && x.owner_id === user);
    return g?.status === 'complete' ? g.id : null;
  };
  const ladder = t.format === 'stepladder';
  // Stepladder qualifying: everyone's game (round 0).
  const qualifyingRows = matches.filter((m) => m.round === 0);
  const ranked = ladder ? await qualifyingScores(db, id) : [];
  const qualifying = ladder
    ? entrants
        .filter((e) => e.seed != null)
        .map((e) => {
          const q = ranked.find((r) => r.userId === e.user_id);
          const row = qualifyingRows.find((m) => m.player1 === e.user_id);
          return {
            name: e.name,
            isYou: e.user_id === me,
            score: q?.scratch ?? null,
            handicap: t.handicap ? hdcpOf(e.user_id) : 0,
            total: q?.score ?? null,
            gameId: q?.gameId ?? null,
            /** Still to bowl (null once qualifying is over and they didn't). */
            pending: !q && !!row,
            matchId: row?.id ?? null,
          };
        })
        .sort((a, b) => (b.total ?? -1) - (a.total ?? -1))
    : null;
  const myQualifier = ladder ? qualifyingRows.find((m) => m.player1 === me && !m.winner) : undefined;
  return {
    id: t.id,
    name: t.name,
    patternId: t.pattern_id,
    handicap: t.handicap,
    format: t.format,
    status: t.status,
    /** Stepladder: qualifying standings, and whether qualifying is still open. */
    qualifying,
    qualifyingOpen: ladder && t.status === 'running' && rounds === 0,
    finalists: ladder ? Math.min(5, ranked.length) : null,
    myQualifier: myQualifier
      ? { matchId: myQualifier.id, started: games.some((g) => g.match === myQualifier.id && g.owner_id === me) }
      : null,
    isOrganiser: t.created_by === me,
    canManage: t.created_by === me || admin,
    champion: name(t.champion_id),
    entrants: entrants.map((e) => ({ name: e.name, seed: e.seed, average: e.average_at_start, isYou: e.user_id === me })),
    rounds: Array.from({ length: rounds }, (_, i) => ({
      round: i + 1,
      name: ladder ? stepladderRoundName(i + 1, rounds) : roundName(i + 1, rounds),
      matches: matches
        .filter((m) => m.round === i + 1)
        .map((m) => ({
          id: m.id,
          player1: name(m.player1),
          player2: name(m.player2),
          score1: scoreOf(m.id, m.player1),
          score2: scoreOf(m.id, m.player2),
          /** Finished games, to watch. */
          game1: gameOf(m.id, m.player1),
          game2: gameOf(m.id, m.player2),
          handicap1: hdcpOf(m.player1),
          handicap2: hdcpOf(m.player2),
          winner: name(m.winner),
          isMine: m.player1 === me || m.player2 === me,
          myGameDone: games.some((g) => g.match === m.id && g.owner_id === me && g.status === 'complete'),
          bye: m.round === 1 && (!m.player1 || !m.player2),
        })),
    })),
  };
}
