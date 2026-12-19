import {
  gameHonors,
  HONORS,
  gameReport,
  Match,
  seriesHonor,
  type GameReport,
  type HonorId,
  type PlayerSetup,
  type ShotRecord,
} from '@pinaction/core';
import type { Release } from '@pinaction/core';
import type { Db } from './db';

interface Row {
  id: string;
  pattern_id: string;
  pair: boolean;
  completed_at: Date;
  league_id: string | null;
  league_week: number | null;
  career_entry_id: string | null;
  slot: number;
  bumpers: boolean;
}

export interface Honor {
  id: HonorId;
  date: string;
  /** The game's score, or the series total. */
  score: number;
  gameIds: string[];
}

/** A gap longer than this between games starts a new session (for three-game sets outside leagues and events). */
const SESSION_GAP_MS = 3 * 3600_000;

/**
 * Every honor score and the deeper stats, worked out from all of a bowler's
 * finished games (so games from before this feature count too).
 *
 * Three-game sets for series honors: a league week's games, a career event's
 * games, otherwise games bowled in one sitting (less than 3 hours apart),
 * taken in threes in the order they were finished.
 */
export async function honorsAndStats(db: Db, userId: string) {
  const games = (
    await db.query<Row>(
      `select g.id, g.pattern_id, g.pair, g.completed_at, g.league_id, g.league_week, g.career_entry_id, p.slot, p.bumpers
         from games g join game_players p on p.game_id = g.id
        where p.user_id = $1 and g.status = 'complete' and p.score is not null
        order by g.completed_at, g.id`,
      [userId],
    )
  ).rows;
  const ids = games.map((g) => g.id);
  const players = (
    await db.query<{
      game_id: string;
      slot: number;
      name: string;
      style_id: string;
      hand: 'right' | 'left';
      ball_id: string;
      bumpers: boolean;
      release: Release | null;
    }>(
      `select game_id, slot, name, style_id, hand, ball_id, bumpers, release from game_players where game_id = any($1) order by game_id, slot`,
      [ids],
    )
  ).rows;
  const rolls = (
    await db.query<{ game_id: string; record: ShotRecord }>(
      `select game_id, record from rolls where game_id = any($1) order by game_id, seq`,
      [ids],
    )
  ).rows;
  const setupsOf = new Map<string, PlayerSetup[]>();
  for (const p of players) {
    const list = setupsOf.get(p.game_id) ?? [];
    list.push({ name: p.name, styleId: p.style_id, hand: p.hand, ballId: p.ball_id, bumpers: p.bumpers });
    setupsOf.set(p.game_id, list);
  }
  const rollsOf = new Map<string, ShotRecord[]>();
  for (const r of rolls) {
    const list = rollsOf.get(r.game_id) ?? [];
    list.push(r.record);
    rollsOf.set(r.game_id, list);
  }

  const reports: { game: Row; report: GameReport }[] = [];
  for (const g of games) {
    try {
      const m = Match.restore(setupsOf.get(g.id) ?? [], g.pattern_id, rollsOf.get(g.id) ?? [], { pair: g.pair });
      reports.push({ game: g, report: gameReport(m.players[g.slot].game) });
    } catch {
      // A game that can't be rebuilt (shouldn't happen) is left out rather than breaking the page.
    }
  }

  const honors: Honor[] = [];
  const at = (g: Row) => g.completed_at.toISOString();
  let first200 = false;
  let first250 = false;
  for (const { game, report } of reports) {
    for (const id of gameHonors(report)) honors.push({ id, date: at(game), score: report.score, gameIds: [game.id] });
    if (!first200 && report.score >= 200) {
      first200 = true;
      honors.push({ id: 'first-200', date: at(game), score: report.score, gameIds: [game.id] });
    }
    if (!first250 && report.score >= 250) {
      first250 = true;
      honors.push({ id: 'first-250', date: at(game), score: report.score, gameIds: [game.id] });
    }
  }

  // Three-game sets.
  const sets = new Map<string, typeof reports>();
  let session = 0;
  let last: number | null = null;
  for (const r of reports) {
    const t = r.game.completed_at.getTime();
    let key: string;
    if (r.game.league_id) key = `league:${r.game.league_id}:${r.game.league_week}`;
    else if (r.game.career_entry_id) key = `career:${r.game.career_entry_id}`;
    else {
      if (last !== null && t - last > SESSION_GAP_MS) session++;
      last = t;
      key = `session:${session}`;
    }
    const list = sets.get(key) ?? [];
    list.push(r);
    sets.set(key, list);
  }
  /** Every three-game set (for records), bumpers games left out of records. */
  const series: { score: number; date: string; gameIds: string[]; bumpers: boolean }[] = [];
  for (const list of sets.values()) {
    for (let i = 0; i + 3 <= list.length; i += 3) {
      const three = list.slice(i, i + 3);
      const total = three.reduce((s, x) => s + x.report.score, 0);
      const id = seriesHonor(total);
      if (id) honors.push({ id, date: at(three[2].game), score: total, gameIds: three.map((x) => x.game.id) });
      series.push({
        score: total,
        date: at(three[2].game),
        gameIds: three.map((x) => x.game.id),
        bumpers: three.some((x) => x.game.bumpers),
      });
    }
  }
  honors.sort((a, b) => b.date.localeCompare(a.date));

  const sum = (f: (r: GameReport) => number) => reports.reduce((s, x) => s + f(x.report), 0);
  const pct = (made: number, chances: number) => (chances ? Math.round((100 * made) / chances) : null);
  const spareChances = sum((r) => r.spareChances);
  return {
    honors,
    series,
    /** Games with bumpers, which don't count for records. */
    bumperGames: new Set(reports.filter((x) => x.game.bumpers).map((x) => x.game.id)),
    stats: {
      games: reports.length,
      sparePct: pct(
        sum((r) => r.sparesMade),
        spareChances,
      ),
      singlePinPct: pct(
        sum((r) => r.singlePinMade),
        sum((r) => r.singlePinChances),
      ),
      splitPct: pct(
        sum((r) => r.splitsMade),
        sum((r) => r.splitChances),
      ),
      cleanGames: reports.filter((x) => x.report.clean).length,
      games200: reports.filter((x) => x.report.score >= 200).length,
      games250: reports.filter((x) => x.report.score >= 250).length,
      longestStreak: Math.max(0, ...reports.map((x) => x.report.longestStreak)),
      sevenTen: { left: sum((r) => r.sevenTen.left), made: sum((r) => r.sevenTen.made) },
      toughestSpares: toughest(reports.map((x) => x.report)),
    },
  };
}

/** The leaves missed most (at least twice), with how often they were made. */
function toughest(reports: GameReport[]) {
  const all = new Map<string, { left: number; made: number }>();
  for (const r of reports)
    for (const [leave, v] of Object.entries(r.leaves)) {
      const a = all.get(leave) ?? { left: 0, made: 0 };
      a.left += v.left;
      a.made += v.made;
      all.set(leave, a);
    }
  return [...all.entries()]
    .map(([leave, v]) => ({ leave, left: v.left, made: v.made, missed: v.left - v.made }))
    .filter((x) => x.missed >= 2)
    .sort((a, b) => b.missed - a.missed || a.made / a.left - b.made / b.left)
    .slice(0, 5);
}

export interface RecordEntry {
  name: string;
  score: number;
  date: string;
  gameIds: string[];
}

/**
 * The house records and honor board, across every bowler: high games and
 * series (all time and this month) and every honor score, newest first.
 * Games bowled with bumpers don't count. Worked out from the saved balls, so
 * it's cached for a minute.
 */
export async function houseRecords(db: Db, now = new Date()) {
  const users = (
    await db.query<{ id: string; name: string }>(
      `select distinct u.id, u.display_name as name from users u join game_players p on p.user_id = u.id
         join games g on g.id = p.game_id where g.status = 'complete'`,
    )
  ).rows;
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const games: RecordEntry[] = [];
  const series: RecordEntry[] = [];
  const honorRoll: (RecordEntry & { id: HonorId })[] = [];
  for (const u of users) {
    const h = await honorsAndStats(db, u.id);
    const scores = (
      await db.query<{ id: string; score: number; completed_at: Date }>(
        `select g.id, p.score, g.completed_at from games g join game_players p on p.game_id = g.id
          where p.user_id = $1 and g.status = 'complete' and p.score is not null and not p.bumpers`,
        [u.id],
      )
    ).rows;
    for (const g of scores) games.push({ name: u.name, score: g.score, date: g.completed_at.toISOString(), gameIds: [g.id] });
    for (const s of h.series) if (!s.bumpers) series.push({ name: u.name, score: s.score, date: s.date, gameIds: s.gameIds });
    for (const x of h.honors)
      if (HONORS[x.id].kind === 'honor' && !x.gameIds.some((g) => h.bumperGames.has(g)))
        honorRoll.push({ id: x.id, name: u.name, score: x.score, date: x.date, gameIds: x.gameIds });
  }
  const top = (list: RecordEntry[], since?: string) =>
    list
      .filter((e) => !since || e.date >= since)
      .sort((a, b) => b.score - a.score || a.date.localeCompare(b.date))
      .slice(0, 5);
  return {
    month: monthStart.slice(0, 7),
    highGame: { allTime: top(games), month: top(games, monthStart) },
    highSeries: { allTime: top(series), month: top(series, monthStart) },
    honorRoll: honorRoll.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 50),
  };
}
