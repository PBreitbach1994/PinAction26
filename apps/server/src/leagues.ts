import { average, getOilPattern, handicap, matchPoints, roundRobin, type WeekEntry } from '@pinaction/core';
import { transaction, type Db, type Pool } from './db';
import { HttpError } from './errors';

const DAY = 86_400_000;

interface LeagueRow {
  id: string;
  name: string;
  created_by: string;
  pattern_id: string;
  games_per_week: number;
  weeks: number;
  start_date: Date;
  handicap_base: number;
  handicap_pct: number;
}

/** Week number (1-based) on a date; 0 before the start, weeks + 1 after the end. */
export function weekOf(l: Pick<LeagueRow, 'start_date' | 'weeks'>, now = Date.now()): number {
  const start = Date.UTC(l.start_date.getUTCFullYear(), l.start_date.getUTCMonth(), l.start_date.getUTCDate());
  if (now < start) return 0;
  return Math.min(l.weeks + 1, Math.floor((now - start) / (7 * DAY)) + 1);
}

export async function createLeague(
  db: Db,
  userId: string,
  input: {
    name: string;
    patternId: string;
    gamesPerWeek: number;
    weeks: number;
    startDate: string;
    handicapBase: number;
    handicapPct: number;
  },
) {
  if (getOilPattern(input.patternId).id !== input.patternId) throw new HttpError(400, 'Unknown pattern');
  const { rows } = await db.query<{ id: string }>(
    `insert into leagues (name, created_by, pattern_id, games_per_week, weeks, start_date, handicap_base, handicap_pct)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [input.name, userId, input.patternId, input.gamesPerWeek, input.weeks, input.startDate, input.handicapBase, input.handicapPct],
  );
  await db.query(`insert into league_members (league_id, user_id) values ($1, $2)`, [rows[0].id, userId]);
  return rows[0].id;
}

async function loadLeague(db: Db, id: string): Promise<LeagueRow> {
  const { rows } = await db.query<LeagueRow>(`select * from leagues where id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, 'League not found');
  return rows[0];
}

export async function listLeagues(db: Db, me: string) {
  const { rows } = await db.query<LeagueRow & { members: number; joined: boolean }>(
    `select l.*, (select count(*)::int from league_members m where m.league_id = l.id) as members,
            exists (select 1 from league_members m where m.league_id = l.id and m.user_id = $1) as joined
       from leagues l order by l.start_date desc, l.created_at desc limit 50`,
    [me],
  );
  return rows.map((l) => ({
    id: l.id,
    name: l.name,
    patternId: l.pattern_id,
    gamesPerWeek: l.games_per_week,
    weeks: l.weeks,
    startDate: l.start_date.toISOString().slice(0, 10),
    week: weekOf(l),
    members: l.members,
    joined: l.joined,
  }));
}

export async function joinLeague(db: Db, me: string, id: string) {
  const l = await loadLeague(db, id);
  if (weekOf(l) > l.weeks) throw new HttpError(409, 'This league has finished');
  await db.query(`insert into league_members (league_id, user_id) values ($1, $2) on conflict do nothing`, [id, me]);
}

/** Everything about a league: this week's pairings, standings, my games. */
export async function leagueDetail(db: Db, me: string, id: string) {
  const l = await loadLeague(db, id);
  const members = (
    await db.query<{ user_id: string; name: string }>(
      `select m.user_id, u.display_name as name from league_members m join users u on u.id = m.user_id
        where m.league_id = $1 order by m.joined_at, u.id`,
      [id],
    )
  ).rows;
  const games = (
    await db.query<{ owner_id: string; league_week: number; status: string; score: number | null; id: string; created_at: Date }>(
      `select g.id, g.owner_id, g.league_week, g.status, p.score, g.created_at from games g join game_players p on p.game_id = g.id and p.slot = 0
        where g.league_id = $1 and g.status <> 'abandoned' order by g.created_at`,
      [id],
    )
  ).rows;
  // Overall averages (for week-1 handicaps).
  const overall = new Map(
    (
      await db.query<{ user_id: string; avg: number | null }>(
        `select p.user_id, floor(avg(p.score))::int as avg from game_players p join games g on g.id = p.game_id
          where p.user_id = any($1) and g.status = 'complete' and g.league_id is null and p.score is not null group by p.user_id`,
        [members.map((m) => m.user_id)],
      )
    ).rows.map((r) => [r.user_id, r.avg]),
  );
  const current = weekOf(l);
  const lastWeek = Math.min(current, l.weeks);
  const scoresIn = (user: string, week: number) =>
    games.filter((g) => g.owner_id === user && g.league_week === week && g.status === 'complete').map((g) => g.score!);
  const averageBefore = (user: string, week: number) => {
    const prior = games.filter((g) => g.owner_id === user && g.league_week < week && g.status === 'complete').map((g) => g.score!);
    return average(prior) ?? overall.get(user) ?? null;
  };

  const table = new Map(
    members.map((m) => [m.user_id, { name: m.name, points: 0, pinsWithHandicap: 0, games: [] as number[], highGame: 0, highSeries: 0 }]),
  );
  const weeks: { week: number; pairs: { a: string; b: string | null; pointsA: number; pointsB: number }[] }[] = [];
  for (let w = 1; w <= lastWeek; w++) {
    const entry = (user: string): WeekEntry => {
      const avg = averageBefore(user, w);
      return { games: scoresIn(user, w), handicap: handicap(avg, l.handicap_base, l.handicap_pct), average: avg };
    };
    const pairs = roundRobin(
      members.map((m) => m.user_id),
      w,
    ).map(([a, b]) => {
      const ea = entry(a);
      const eb = b ? entry(b) : null;
      const [pa, pb] = matchPoints(ea, eb, l.games_per_week);
      for (const [u, e, pts] of [[a, ea, pa], ...(b && eb ? [[b, eb, pb]] : [])] as [string, WeekEntry, number][]) {
        const row = table.get(u)!;
        row.points += pts;
        row.pinsWithHandicap += e.games.reduce((x, y) => x + y + e.handicap, 0);
        row.games.push(...e.games);
        row.highGame = Math.max(row.highGame, ...e.games, 0);
        if (e.games.length === l.games_per_week)
          row.highSeries = Math.max(
            row.highSeries,
            e.games.reduce((x, y) => x + y, 0),
          );
      }
      return { a: table.get(a)!.name, b: b ? table.get(b)!.name : null, pointsA: pa, pointsB: pb };
    });
    weeks.push({ week: w, pairs });
  }
  const standings = [...table.entries()]
    .map(([userId, r]) => ({
      userId,
      isYou: userId === me,
      name: r.name,
      points: r.points,
      pinsWithHandicap: r.pinsWithHandicap,
      average: average(r.games),
      highGame: r.highGame,
      highSeries: r.highSeries,
    }))
    .sort((a, b) => b.points - a.points || b.pinsWithHandicap - a.pinsWithHandicap);
  const isMember = members.some((m) => m.user_id === me);
  const myThisWeek = games.filter((g) => g.owner_id === me && g.league_week === current);
  return {
    id: l.id,
    name: l.name,
    patternId: l.pattern_id,
    gamesPerWeek: l.games_per_week,
    weeks: l.weeks,
    startDate: l.start_date.toISOString().slice(0, 10),
    handicapBase: l.handicap_base,
    handicapPct: l.handicap_pct,
    week: current,
    isMember,
    myHandicap:
      isMember && current >= 1 && current <= l.weeks ? handicap(averageBefore(me, current), l.handicap_base, l.handicap_pct) : null,
    myGamesThisWeek: myThisWeek.filter((g) => g.status === 'complete').map((g) => g.score),
    myGameInProgress: myThisWeek.find((g) => g.status === 'in_progress')?.id ?? null,
    thisWeek: weeks.find((w) => w.week === current) ?? null,
    standings: standings.map(({ userId: _u, ...r }) => r),
  };
}

/** Starts (or returns) my next league game this week. */
export async function leagueGame(
  pool: Pool,
  me: string,
  id: string,
  setup: { name: string; styleId: string; hand: string; ballId: string },
) {
  return transaction(pool, async (c) => {
    const l = await loadLeague(c, id);
    const isMember = await c.query(`select 1 from league_members where league_id = $1 and user_id = $2`, [id, me]);
    if (!isMember.rowCount) throw new HttpError(403, 'Join the league first');
    const week = weekOf(l);
    if (week < 1) throw new HttpError(409, `The league starts on ${l.start_date.toISOString().slice(0, 10)}`);
    if (week > l.weeks) throw new HttpError(409, 'This league has finished');
    // One at a time; serialise per bowler and league.
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`${id}:${me}`]);
    const mine = (
      await c.query<{ id: string; status: string }>(
        `select id, status from games where league_id = $1 and league_week = $2 and owner_id = $3 and status <> 'abandoned'`,
        [id, week, me],
      )
    ).rows;
    const inProgress = mine.find((g) => g.status === 'in_progress');
    if (inProgress) return inProgress.id;
    if (mine.length >= l.games_per_week) throw new HttpError(409, `You've bowled your ${l.games_per_week} games this week`);
    const g = await c.query<{ id: string }>(
      `insert into games (owner_id, pattern_id, league_id, league_week) values ($1, $2, $3, $4) returning id`,
      [me, l.pattern_id, id, week],
    );
    await c.query(
      `insert into game_players (game_id, slot, user_id, name, style_id, hand, ball_id, bumpers) values ($1, 0, $2, $3, $4, $5, $6, false)`,
      [g.rows[0].id, me, setup.name.slice(0, 16), setup.styleId, setup.hand, setup.ballId],
    );
    return g.rows[0].id;
  });
}
