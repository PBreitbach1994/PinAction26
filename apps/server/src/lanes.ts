import { encodeOils, Match, type GameConditions, type LanePrep, type PlayerSetup, type ShotRecord } from '@pinaction/core';
import type { Db } from './db';

/**
 * Puts a new game on its pair of lanes, in the state the lanes are in by now
 * (see core's conditions.ts). `previousGameId` is the bowler's last game when
 * they stay on the same pair: its exact oil carries over.
 */
export async function setLanes(db: Db, gameId: string, c: GameConditions, previousGameId?: string) {
  const oil = c.staysOnPair && previousGameId ? await oilLeftBy(db, previousGameId, c.lane) : undefined;
  const prep: LanePrep = { traffic: c.traffic, ...(oil ? { oil } : {}) };
  await db.query(`update games set lane = $2, pair = true, prep = $3 where id = $1`, [gameId, c.lane, JSON.stringify(prep)]);
}

/** The oil a finished game left on the pair, if it was bowled on this pair. */
async function oilLeftBy(db: Db, gameId: string, lane: number): Promise<string | undefined> {
  const g = (
    await db.query<{ pattern_id: string; lane: number; pair: boolean; prep: LanePrep | null }>(
      `select pattern_id, lane, pair, prep from games where id = $1`,
      [gameId],
    )
  ).rows[0];
  if (!g?.pair || g.lane !== lane) return undefined;
  const setups = (
    await db.query<PlayerSetup>(
      `select name, style_id as "styleId", hand, ball_id as "ballId", bumpers from game_players where game_id = $1 order by slot`,
      [gameId],
    )
  ).rows;
  const records = (await db.query<{ record: ShotRecord }>(`select record from rolls where game_id = $1 order by seq`, [gameId])).rows;
  const match = Match.restore(
    setups,
    g.pattern_id,
    records.map((r) => r.record),
    { pair: true, prep: g.prep },
  );
  return encodeOils(match.oils);
}
