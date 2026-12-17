import { dailyChallenge, getChallenge, scoreChallenge, type ChallengeDef } from '@pinaction/core';
import type { Db } from './db';
import { HttpError } from './errors';

const DAY = 86_400_000;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/**
 * Finds a challenge by id. Daily challenges are only open around their own
 * day (a day either side, so time zones don't lock anyone out).
 */
export function findChallenge(id: string, now = Date.now()): ChallengeDef {
  const daily = /^daily-(\d{4}-\d{2}-\d{2})$/.exec(id);
  if (daily) {
    const open = [isoDay(now - DAY), isoDay(now), isoDay(now + DAY)];
    if (!open.includes(daily[1])) throw new HttpError(422, 'That daily challenge is closed');
    return dailyChallenge(daily[1]);
  }
  const c = getChallenge(id);
  if (!c) throw new HttpError(404, 'Unknown challenge');
  return c;
}

/** Records a finished attempt. The server scores it from the pins left after each ball. */
export async function recordAttempt(db: Db, userId: string, challengeId: string, standing: number[][]) {
  const def = findChallenge(challengeId);
  if (standing.length !== def.balls) throw new HttpError(422, `This challenge has ${def.balls} balls`);
  let total: number;
  try {
    total = scoreChallenge(def, standing).total;
  } catch (err) {
    throw new HttpError(422, (err as Error).message);
  }
  const best = await bestScore(db, userId, def.id);
  await db.query(`insert into challenge_attempts (user_id, challenge_id, score, balls) values ($1, $2, $3, $4)`, [
    userId,
    def.id,
    total,
    JSON.stringify(standing),
  ]);
  return { score: total, previousBest: best, newBest: best === null || total > best };
}

async function bestScore(db: Db, userId: string, challengeId: string): Promise<number | null> {
  const { rows } = await db.query<{ best: number | null }>(
    `select max(score)::int as best from challenge_attempts where user_id = $1 and challenge_id = $2`,
    [userId, challengeId],
  );
  return rows[0].best;
}

export async function myBests(db: Db, userId: string): Promise<Record<string, number>> {
  const { rows } = await db.query<{ challenge_id: string; best: number }>(
    `select challenge_id, max(score)::int as best from challenge_attempts where user_id = $1 group by challenge_id`,
    [userId],
  );
  return Object.fromEntries(rows.map((r) => [r.challenge_id, r.best]));
}

/** Each player's best score on a challenge, highest first (earliest wins a tie). */
export async function leaderboard(db: Db, challengeId: string, limit = 20) {
  const { rows } = await db.query<{ name: string; score: number; at: Date }>(
    `select distinct on (a.user_id) u.display_name as name, a.score, a.created_at as at
       from challenge_attempts a join users u on u.id = a.user_id
      where a.challenge_id = $1
      order by a.user_id, a.score desc, a.created_at`,
    [challengeId],
  );
  return rows
    .sort((a, b) => b.score - a.score || a.at.getTime() - b.at.getTime())
    .slice(0, limit)
    .map((r) => ({ name: r.name, score: r.score }));
}
