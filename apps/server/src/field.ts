import {
  eventField,
  framesDone,
  gameThrough,
  getEvent,
  handicap,
  Match,
  roundName,
  stepladderRoundName,
  type Field,
  type PlayerGame,
  type PlayerSetup,
  type ShotRecord,
} from '@pinaction/core';
import { eventContext } from './career';
import type { Db } from './db';
import { HttpError } from './errors';
import { HANDICAP_BASE, HANDICAP_PCT } from './tournaments';

/**
 * Who you are up against in a game, for the standings on screen while you
 * bowl. Career rivals are simulated, so their whole games are sent and the
 * device reveals them frame by frame. Real opponents' games are only sent
 * through the last frame you have finished yourself (`live`: ask again after
 * each frame), so nobody bowls knowing the score they have to beat.
 */
export type GameField = Field & { live: boolean };

interface Row {
  owner_id: string;
  career_entry_id: string | null;
  duel_id: string | null;
  tournament_match_id: string | null;
  league_id: string | null;
  league_week: number | null;
}

/** Null for a game that isn't against anyone (practice, live rooms: everyone is on the scoreboard). */
export async function gameField(db: Db, me: string, gameId: string): Promise<GameField | null> {
  const g = (
    await db.query<Row>(
      `select owner_id, career_entry_id, duel_id, tournament_match_id, league_id, league_week from games where id = $1 and owner_id = $2`,
      [gameId, me],
    )
  ).rows[0];
  if (!g) throw new HttpError(404, 'Game not found');
  if (g.career_entry_id) {
    const c = await eventContext(db, me, g.career_entry_id, gameId);
    const field = c && getEvent(c.eventId) ? eventField(c) : null;
    return field && { ...field, live: false };
  }
  if (g.duel_id) return duelField(db, gameId, g.duel_id, me);
  if (g.tournament_match_id) return tournamentField(db, gameId, g.tournament_match_id, me);
  if (g.league_id) return leagueField(db, gameId, g.league_id, g.league_week!, me);
  return null;
}

/** Single-bowler games, rebuilt from their saved balls. */
async function gamesOf(db: Db, ids: string[]): Promise<Map<string, PlayerGame>> {
  const out = new Map<string, PlayerGame>();
  if (!ids.length) return out;
  const setups = (
    await db.query<PlayerSetup & { game_id: string }>(
      `select game_id, name, style_id as "styleId", hand, ball_id as "ballId", bumpers from game_players where game_id = any($1) and slot = 0`,
      [ids],
    )
  ).rows;
  const rolls = (
    await db.query<{ game_id: string; record: ShotRecord }>(
      `select game_id, record from rolls where game_id = any($1) order by game_id, seq`,
      [ids],
    )
  ).rows;
  for (const s of setups) {
    // The pattern only matters for the oil, which scoring never looks at.
    const records = rolls.filter((r) => r.game_id === s.game_id).map((r) => r.record);
    out.set(s.game_id, Match.restore([s], 'house-40', records).players[0].game);
  }
  return out;
}

const NOT_STARTED: PlayerGame = { frames: [] };

/** Everyone's games, cut to the frames I have finished. */
async function visible(db: Db, mine: string, theirs: (string | null)[]): Promise<PlayerGame[]> {
  const games = await gamesOf(db, [mine, ...theirs.filter((x): x is string => !!x)]);
  const frames = framesDone(games.get(mine) ?? NOT_STARTED);
  return theirs.map((id) => gameThrough((id && games.get(id)) || NOT_STARTED, frames));
}

async function duelField(db: Db, gameId: string, duelId: string, me: string): Promise<GameField> {
  const other = (
    await db.query<{ name: string; game_id: string | null }>(
      `select u.display_name as name, g.id as game_id
         from duels d join users u on u.id = case when d.challenger_id = $2 then d.opponent_id else d.challenger_id end
         left join games g on g.duel_id = d.id and g.owner_id = u.id and g.status <> 'abandoned'
        where d.id = $1`,
      [duelId, me],
    )
  ).rows[0];
  const [game] = await visible(db, gameId, [other.game_id]);
  return { kind: 'match', title: 'Duel', before: 0, rivals: [{ name: other.name, before: 0, game }], cut: 0, tieToMe: false, live: true };
}

async function tournamentField(db: Db, gameId: string, matchId: string, me: string): Promise<GameField | null> {
  const m = (
    await db.query<{
      tournament_id: string;
      round: number;
      player1: string | null;
      player2: string | null;
      name: string;
      handicap: boolean;
      format: string;
      rounds: number;
    }>(
      `select m.tournament_id, m.round, m.player1, m.player2, t.name, t.handicap, t.format,
              (select max(round)::int from tournament_matches x where x.tournament_id = m.tournament_id) as rounds
         from tournament_matches m join tournaments t on t.id = m.tournament_id where m.id = $1`,
      [matchId],
    )
  ).rows[0];
  if (!m) return null; // a qualifying slot removed when qualifying closed
  const qualifying = m.round === 0;
  const entrants = (
    await db.query<{ user_id: string; name: string; seed: number; average_at_start: number | null; game_id: string | null }>(
      `select e.user_id, u.display_name as name, e.seed, e.average_at_start, g.id as game_id
         from tournament_entrants e join users u on u.id = e.user_id
         left join tournament_matches q on q.tournament_id = e.tournament_id
              and ((q.round = 0 and $3 and q.player1 = e.user_id) or (not $3 and q.id = $2))
         left join games g on g.tournament_match_id = q.id and g.owner_id = e.user_id and g.status <> 'abandoned'
        where e.tournament_id = $1 and e.seed is not null order by e.seed`,
      [m.tournament_id, matchId, qualifying],
    )
  ).rows;
  const hdcp = (e: { average_at_start: number | null }) => (m.handicap ? handicap(e.average_at_start, HANDICAP_BASE, HANDICAP_PCT) : 0);
  const mine = entrants.find((e) => e.user_id === me)!;
  const rivals = entrants.filter((e) => e.user_id !== me && (qualifying || e.user_id === m.player1 || e.user_id === m.player2));
  const games = await visible(
    db,
    gameId,
    rivals.map((r) => r.game_id),
  );
  return {
    kind: qualifying ? 'standings' : 'match',
    title: qualifying
      ? `${m.name}: qualifying`
      : `${m.name}: ${m.format === 'stepladder' ? stepladderRoundName(m.round, m.rounds) : roundName(m.round, m.rounds)}`,
    before: hdcp(mine),
    rivals: rivals.map((r, i) => ({ name: r.name, before: hdcp(r), game: games[i] })),
    cut: qualifying ? 5 : 0,
    tieToMe: !qualifying && rivals.every((r) => mine.seed < r.seed),
    live: true,
  };
}

/** League night: everyone's pinfall this week, through the same game. Without handicap, which settles the points later. */
async function leagueField(db: Db, gameId: string, leagueId: string, week: number, me: string): Promise<GameField> {
  const rows = (
    await db.query<{ id: string; owner_id: string; name: string; status: string; score: number | null; games_per_week: number }>(
      `select g.id, g.owner_id, u.display_name as name, g.status, p.score, l.games_per_week
         from games g join users u on u.id = g.owner_id join leagues l on l.id = g.league_id
         join game_players p on p.game_id = g.id and p.slot = 0
        where g.league_id = $1 and g.league_week = $2 and g.status <> 'abandoned' order by g.created_at`,
      [leagueId, week],
    )
  ).rows;
  const by = new Map<string, typeof rows>();
  for (const r of rows) by.set(r.owner_id, [...(by.get(r.owner_id) ?? []), r]);
  const mine = by.get(me) ?? [];
  const n = Math.max(
    0,
    mine.findIndex((r) => r.id === gameId),
  );
  const before = (games: typeof rows) => games.slice(0, n).reduce((s, r) => s + (r.score ?? 0), 0);
  // Only bowlers who have got as far as this game: earlier totals would not compare.
  const rivals = [...by.entries()].filter(([owner, games]) => owner !== me && games.length > n).map(([, games]) => games);
  const games = await visible(
    db,
    gameId,
    rivals.map((r) => r[n].id),
  );
  return {
    kind: 'standings',
    title: `League night, game ${n + 1} of ${rows[0]?.games_per_week ?? n + 1} (scratch)`,
    before: before(mine),
    rivals: rivals.map((r, i) => ({ name: r[0].name, before: before(r), game: games[i] })),
    cut: 0,
    tieToMe: true,
    live: true,
  };
}
