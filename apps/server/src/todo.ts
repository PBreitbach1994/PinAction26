import type { Db } from './db';
import { listDuels } from './duels';
import { leagueDetail, weekOf } from './leagues';

/** What the bowler has waiting online: shown as a badge on the menu. */
export async function onlineTodo(db: Db, me: string) {
  const duels = (await listDuels(db, me)).filter((d) => d.status === 'open' && !d.me.finished).length;

  // Leagues in season that I'm in, with games left for me this week.
  const mine = (
    await db.query<{ id: string; start_date: Date; weeks: number }>(
      `select l.id, l.start_date, l.weeks from leagues l join league_members m on m.league_id = l.id and m.user_id = $1`,
      [me],
    )
  ).rows.filter((l) => {
    const w = weekOf(l);
    return w >= 1 && w <= l.weeks;
  });
  let leagues = 0;
  for (const l of mine) {
    const d = await leagueDetail(db, me, l.id);
    if (d.inThisWeek && (d.myGameInProgress || d.myGamesThisWeek.length < d.gamesPerWeek)) leagues++;
  }

  // Tournament matches ready for me that I haven't finished.
  const tournaments = (
    await db.query<{ n: number }>(
      `select count(*)::int as n from tournament_matches m
        where (m.player1 = $1 or m.player2 = $1) and m.player1 is not null and (m.player2 is not null or m.round = 0) and m.winner is null
          and not exists (select 1 from games g where g.tournament_match_id = m.id and g.owner_id = $1 and g.status = 'complete')`,
      [me],
    )
  ).rows[0].n;
  return { duels, leagues, tournaments, total: duels + leagues + tournaments };
}
