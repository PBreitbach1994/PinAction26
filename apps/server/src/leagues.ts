import type { Release } from '@pinaction/core';
import { average, getOilPattern, handicap, matchPoints, roundRobin, sharedConditions, teamEntry, type WeekEntry } from '@pinaction/core';
import { transaction, type Db, type Pool } from './db';
import { setLanes } from './lanes';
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
  team_size: number | null;
}

/** Week number (1-based) on a date; 0 before the start, weeks + 1 after the end. */
export function weekOf(l: Pick<LeagueRow, 'start_date' | 'weeks'>, now = Date.now()): number {
  const start = Date.UTC(l.start_date.getUTCFullYear(), l.start_date.getUTCMonth(), l.start_date.getUTCDate());
  if (now < start) return 0;
  return Math.min(l.weeks + 1, Math.floor((now - start) / (7 * DAY)) + 1);
}

/** When week `w` starts. */
export function weekStart(l: Pick<LeagueRow, 'start_date'>, w: number): number {
  const start = Date.UTC(l.start_date.getUTCFullYear(), l.start_date.getUTCMonth(), l.start_date.getUTCDate());
  return start + (w - 1) * 7 * DAY;
}

/**
 * Who is in the pairings for week `w`: everyone who joined before that week
 * started (anyone who joins during week 1 still counts for week 1). So a
 * bowler who joins mid-season starts the next week, and the weeks already
 * bowled never change.
 */
export function inWeek(l: Pick<LeagueRow, 'start_date'>, joinedAt: Date, w: number): boolean {
  return w === 1 ? joinedAt.getTime() < weekStart(l, 2) : joinedAt.getTime() < weekStart(l, w);
}

export async function createLeague(
  pool: Pool,
  userId: string,
  input: {
    name: string;
    patternId: string;
    gamesPerWeek: number;
    weeks: number;
    startDate: string;
    handicapBase: number;
    handicapPct: number;
    teamSize?: number | null;
    teamName?: string;
  },
) {
  if (getOilPattern(input.patternId).id !== input.patternId) throw new HttpError(400, 'Unknown pattern');
  return transaction(pool, async (c) => {
    const { rows } = await c.query<{ id: string }>(
      `insert into leagues (name, created_by, pattern_id, games_per_week, weeks, start_date, handicap_base, handicap_pct, team_size)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [
        input.name,
        userId,
        input.patternId,
        input.gamesPerWeek,
        input.weeks,
        input.startDate,
        input.handicapBase,
        input.handicapPct,
        input.teamSize ?? null,
      ],
    );
    const team = input.teamSize ? await newTeam(c, rows[0].id, input.teamName!) : null;
    await c.query(`insert into league_members (league_id, user_id, team_id) values ($1, $2, $3)`, [rows[0].id, userId, team]);
    return rows[0].id;
  });
}

async function newTeam(c: Db, leagueId: string, name: string): Promise<string> {
  const { rows } = await c.query<{ id: string }>(
    `insert into league_teams (league_id, name) values ($1, $2) on conflict do nothing returning id`,
    [leagueId, name.trim()],
  );
  if (!rows[0]) throw new HttpError(409, `There's already a team called ${name.trim()}`);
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
    teamSize: l.team_size,
  }));
}

export async function joinLeague(pool: Pool, me: string, id: string, team: { teamId?: string; teamName?: string } = {}) {
  return transaction(pool, async (c) => {
    // One join at a time per league, so a team can't overfill.
    await c.query(`select 1 from leagues where id = $1 for update`, [id]);
    const l = await loadLeague(c, id);
    if (weekOf(l) > l.weeks) throw new HttpError(409, 'This league has finished');
    const already = await c.query(`select 1 from league_members where league_id = $1 and user_id = $2`, [id, me]);
    if (already.rowCount) return;
    let teamId: string | null = null;
    if (l.team_size) {
      if (team.teamName) teamId = await newTeam(c, id, team.teamName);
      else if (team.teamId) {
        const t = (
          await c.query<{ n: number }>(
            `select (select count(*)::int from league_members m where m.team_id = t.id) as n from league_teams t where t.id = $1 and t.league_id = $2`,
            [team.teamId, id],
          )
        ).rows[0];
        if (!t) throw new HttpError(404, 'Team not found');
        if (t.n >= l.team_size) throw new HttpError(409, 'That team is full');
        teamId = team.teamId;
      } else throw new HttpError(422, 'Pick a team to join, or start a new one');
    }
    await c.query(`insert into league_members (league_id, user_id, team_id) values ($1, $2, $3)`, [id, me, teamId]);
  });
}

/** Leaving is only before the season starts: after that it would change weeks already bowled. */
export async function leaveLeague(db: Db, me: string, id: string) {
  const l = await loadLeague(db, id);
  if (l.created_by === me) throw new HttpError(409, 'You run this league: delete it instead');
  if (weekOf(l) >= 1) throw new HttpError(409, 'The season has started; ask the organiser if you need to drop out');
  await db.query(`delete from league_members where league_id = $1 and user_id = $2`, [id, me]);
  // A team with nobody left goes too.
  await db.query(
    `delete from league_teams t where t.league_id = $1 and not exists (select 1 from league_members m where m.team_id = t.id)`,
    [id],
  );
}

/** The organiser (or an admin) can delete a league. Its games stay in everyone's history. */
export async function deleteLeague(db: Db, me: string, id: string, admin: boolean) {
  const l = await loadLeague(db, id);
  if (l.created_by !== me && !admin) throw new HttpError(403, 'Only the organiser can delete this league');
  await db.query(`delete from leagues where id = $1`, [id]);
}

/** Everything about a league: this week's pairings, standings, my games. */
export async function leagueDetail(db: Db, me: string, id: string) {
  const l = await loadLeague(db, id);
  const members = (
    await db.query<{ user_id: string; name: string; joined_at: Date; team_id: string | null }>(
      `select m.user_id, u.display_name as name, m.joined_at, m.team_id from league_members m join users u on u.id = m.user_id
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
  const gamesIn = (user: string, week: number) =>
    games
      .filter((g) => g.owner_id === user && g.league_week === week && g.status === 'complete')
      .map((g) => ({ id: g.id, score: g.score! }));
  const scoresIn = (user: string, week: number) =>
    games.filter((g) => g.owner_id === user && g.league_week === week && g.status === 'complete').map((g) => g.score!);
  const averageBefore = (user: string, week: number) => {
    const prior = games.filter((g) => g.owner_id === user && g.league_week < week && g.status === 'complete').map((g) => g.score!);
    return average(prior) ?? overall.get(user) ?? null;
  };

  const table = new Map(
    members.map((m) => [m.user_id, { name: m.name, points: 0, pinsWithHandicap: 0, games: [] as number[], highGame: 0, highSeries: 0 }]),
  );
  type Played = { id: string; score: number; bowler?: string }[];
  const weeks: {
    week: number;
    pairs: { a: string; b: string | null; pointsA: number; pointsB: number; gamesA: Played; gamesB: Played }[];
  }[] = [];
  /** A bowler's own figures (and, in individual leagues, points). */
  const tally = (u: string, e: WeekEntry, pts: number) => {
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
  };
  // Team leagues.
  const teams = l.team_size
    ? (await db.query<{ id: string; name: string }>(`select id, name from league_teams where league_id = $1 order by created_at, id`, [id]))
        .rows
    : [];
  const teamTable = new Map(teams.map((t) => [t.id, { name: t.name, points: 0, pinsWithHandicap: 0 }]));
  for (let w = 1; w <= lastWeek; w++) {
    const entry = (user: string): WeekEntry => {
      const avg = averageBefore(user, w);
      return { games: scoresIn(user, w), handicap: handicap(avg, l.handicap_base, l.handicap_pct), average: avg };
    };
    if (l.team_size) {
      const bowling = members.filter((m) => m.team_id && inWeek(l, m.joined_at, w));
      const roster = (t: string) => bowling.filter((m) => m.team_id === t);
      const weekOver = w < current;
      const pairs = roundRobin(
        teams.filter((t) => roster(t.id).length > 0).map((t) => t.id),
        w,
      ).map(([a, b]) => {
        const sides = [a, b].map((t) => (t ? roster(t).map((m) => ({ user: m.user_id, name: m.name, e: entry(m.user_id) })) : []));
        const ea = teamEntry(
          sides[0].map((x) => x.e),
          l.games_per_week,
          weekOver,
        );
        const eb = b
          ? teamEntry(
              sides[1].map((x) => x.e),
              l.games_per_week,
              weekOver,
            )
          : null;
        const [pa, pb] = matchPoints(ea, eb, l.games_per_week);
        for (const [t, e, pts] of [[a, ea, pa], ...(b && eb ? [[b, eb, pb]] : [])] as [string, WeekEntry, number][]) {
          const row = teamTable.get(t)!;
          row.points += pts;
          row.pinsWithHandicap += e.games.reduce((x, y) => x + y + e.handicap, 0);
        }
        for (const side of sides) for (const x of side) tally(x.user, x.e, 0);
        const played = (side: (typeof sides)[number]) => side.flatMap((x) => gamesIn(x.user, w).map((g) => ({ ...g, bowler: x.name })));
        return {
          a: teamTable.get(a)!.name,
          b: b ? teamTable.get(b)!.name : null,
          pointsA: pa,
          pointsB: pb,
          gamesA: played(sides[0]),
          gamesB: played(sides[1]),
        };
      });
      weeks.push({ week: w, pairs });
      continue;
    }
    const pairs = roundRobin(
      members.filter((m) => inWeek(l, m.joined_at, w)).map((m) => m.user_id),
      w,
    ).map(([a, b]) => {
      const ea = entry(a);
      const eb = b ? entry(b) : null;
      const [pa, pb] = matchPoints(ea, eb, l.games_per_week);
      for (const [u, e, pts] of [[a, ea, pa], ...(b && eb ? [[b, eb, pb]] : [])] as [string, WeekEntry, number][]) tally(u, e, pts);
      return {
        a: table.get(a)!.name,
        b: b ? table.get(b)!.name : null,
        pointsA: pa,
        pointsB: pb,
        // Finished games, to watch.
        gamesA: gamesIn(a, w),
        gamesB: b ? gamesIn(b, w) : [],
      };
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
  const mine = members.find((m) => m.user_id === me);
  const finished = current > l.weeks;
  const teamStandings = [...teamTable.entries()]
    .map(([teamId, r]) => ({
      id: teamId,
      name: r.name,
      points: r.points,
      pinsWithHandicap: r.pinsWithHandicap,
      isYours: members.some((m) => m.user_id === me && m.team_id === teamId),
      members: members.filter((m) => m.team_id === teamId).map((m) => m.name),
    }))
    .sort((a, b) => b.points - a.points || b.pinsWithHandicap - a.pinsWithHandicap);
  const anyGames = standings.some((r) => r.points > 0 || r.pinsWithHandicap > 0);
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
    isOrganiser: l.created_by === me,
    canLeave: isMember && l.created_by !== me && current < 1,
    /** False for a member who joined this week: they start next week. */
    inThisWeek: !!mine && current >= 1 && current <= l.weeks && inWeek(l, mine.joined_at, current),
    finished,
    champion: finished && anyGames ? (l.team_size ? (teamStandings[0]?.name ?? null) : standings[0].name) : null,
    /** Team leagues: bowlers per team, the teams (with room or not) and their standings. */
    teamSize: l.team_size,
    teams: l.team_size ? teamStandings.map((t) => ({ ...t, full: t.members.length >= l.team_size! })) : null,
    /** Every week so far, newest first. */
    history: [...weeks].reverse(),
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
  setup: { name: string; styleId: string; hand: string; ballId: string; release?: Release | null },
) {
  return transaction(pool, async (c) => {
    const l = await loadLeague(c, id);
    const member = (
      await c.query<{ joined_at: Date }>(`select joined_at from league_members where league_id = $1 and user_id = $2`, [id, me])
    ).rows[0];
    if (!member) throw new HttpError(403, 'Join the league first');
    const week = weekOf(l);
    if (week < 1) throw new HttpError(409, `The league starts on ${l.start_date.toISOString().slice(0, 10)}`);
    if (week > l.weeks) throw new HttpError(409, 'This league has finished');
    if (!inWeek(l, member.joined_at, week))
      throw new HttpError(
        409,
        `You joined this week, so your first league night is week ${week + 1} (from ${new Date(weekStart(l, week + 1)).toISOString().slice(0, 10)})`,
      );
    // One at a time; serialise per bowler and league.
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`${id}:${me}`]);
    const mine = (
      await c.query<{ id: string; status: string }>(
        `select id, status from games where league_id = $1 and league_week = $2 and owner_id = $3 and status <> 'abandoned' order by created_at`,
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
    // League night: one pair all night, so the oil you left in your last game is still there.
    const c0 = sharedConditions(`league:${id}:${week}`, { gamesBefore: mine.length });
    await setLanes(c, g.rows[0].id, { ...c0, staysOnPair: mine.length > 0 }, mine.at(-1)?.id);
    return g.rows[0].id;
  });
}
