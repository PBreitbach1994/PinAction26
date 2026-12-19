import { randomInt } from 'node:crypto';
import {
  addXp,
  applyEventOutcome,
  canEnter,
  hashSeed,
  deoiled,
  soakAfterGame,
  wornGrit,
  careerBowler,
  DEFAULT_LAYOUT,
  eventOutcome,
  applyContractEvent,
  contractOffers,
  releaseContract,
  shopPrice,
  signContract,
  tierMinLevels,
  gamesStillToBowl,
  stepladderFinal,
  EVENTS,
  getBall,
  getEvent,
  newCareer,
  spendPoints,
  standings,
  xpForGame,
  type Attributes,
  type CareerState,
  type GameStats,
  type Layout,
  type Release,
} from '@pinaction/core';
import { transaction, type Db, type Pool } from './db';
import { HttpError } from './errors';

/** The career pro shop: house balls are cheap, catalogue balls use their listed price. */
export function priceOf(ballId: string): number {
  const b = getBall(ballId);
  if (b.id !== ballId) throw new HttpError(400, 'Unknown ball');
  return b.price ?? (b.coverstock === 'plastic' ? 40 : b.coverstock === 'urethane' ? 90 : 140);
}
export const RESURFACE_COST = 15;
export const REDRILL_COST = 40;
export const DEOIL_COST = 10;
export const MAX_ARSENAL = 8;
const STARTER_BALLS = ['house-plastic', 'hybrid-benchmark'];

export interface OwnedBall {
  id: string;
  ballId: string;
  layout: Layout;
  /** Grit it was last resurfaced to. */
  grit: number;
  /** Games bowled with it since then. */
  gamesOnCover: number;
  /** The surface now (smoothed by those games): what it is thrown with. */
  wornGrit: number;
  /** Oil soaked into the cover, 0 (fresh) to 1. */
  soak: number;
}

async function loadState(db: Db, userId: string, lock = false): Promise<CareerState | null> {
  const { rows } = await db.query<{ state: CareerState }>(`select state from careers where user_id = $1 ${lock ? 'for update' : ''}`, [
    userId,
  ]);
  return rows[0]?.state ?? null;
}

async function requireState(db: Db, userId: string, lock = false): Promise<CareerState> {
  const s = await loadState(db, userId, lock);
  if (!s) throw new HttpError(404, 'Start a career first');
  return s;
}

async function saveState(db: Db, userId: string, state: CareerState) {
  await db.query(`update careers set state = $2, updated_at = now() where user_id = $1`, [userId, JSON.stringify(state)]);
}

/** The lane a career game is bowled on (1-24), fixed by its id. */
export function careerLane(gameId: string): number {
  return 1 + (hashSeed(gameId) % 24);
}

export async function arsenal(db: Db, userId: string): Promise<OwnedBall[]> {
  const { rows } = await db.query<{ id: string; ball_id: string; layout: Layout; grit: number; games_on_cover: number; soak: number }>(
    `select id, ball_id, layout, grit, games_on_cover, soak from owned_balls where user_id = $1 order by created_at`,
    [userId],
  );
  return rows.map((r) => ({
    id: r.id,
    ballId: r.ball_id,
    layout: r.layout,
    grit: r.grit,
    gamesOnCover: r.games_on_cover,
    wornGrit: wornGrit(r.grit, r.games_on_cover),
    soak: Number(r.soak),
  }));
}

interface EntryRow {
  id: string;
  event_id: string;
  seed: string;
  status: string;
  place: number | null;
  prize: number | null;
  xp: number | null;
}

/** The active entry with standings so far, and its games. */
async function activeEntry(db: Db, userId: string, playerName: string) {
  const { rows } = await db.query<EntryRow>(
    `select id, event_id, seed, status, place, prize, xp from career_entries where user_id = $1 and status = 'active'`,
    [userId],
  );
  const e = rows[0];
  if (!e) return null;
  const ev = getEvent(e.event_id)!;
  const games = (
    await db.query<{ id: string; status: string; score: number | null }>(
      `select g.id, g.status, p.score from games g join game_players p on p.game_id = g.id and p.slot = 0
        where g.career_entry_id = $1 and g.status <> 'abandoned' order by g.created_at`,
      [e.id],
    )
  ).rows;
  const scores = games.filter((g) => g.status === 'complete').map((g) => g.score!);
  const seed = Number(e.seed);
  const qualifying = scores.slice(0, ev.games);
  const ladder = stepladderFinal(ev, seed, qualifying, scores.slice(ev.games));
  return {
    id: e.id,
    eventId: e.event_id,
    gamesBowled: scores.length,
    gameInProgress: games.find((g) => g.status === 'in_progress')?.id ?? null,
    /** Qualifying standings (in a major, the top five go on to the stepladder). */
    standings: standings(ev, seed, playerName, qualifying),
    stillToBowl: gamesStillToBowl(ev, seed, scores),
    ladder: ladder && {
      ...ladder,
      matches: ladder.matches.map((m) => ({
        ...m,
        a: m.a && { ...m.a, name: m.a.isPlayer ? playerName : m.a.name },
        b: { ...m.b, name: m.b.isPlayer ? playerName : m.b.name },
      })),
      champion: ladder.champion === 'You' ? playerName : ladder.champion,
    },
  };
}

export async function getCareer(db: Db, userId: string, playerName: string) {
  const state = await loadState(db, userId);
  if (!state) return { career: null };
  const recent = (
    await db.query<EntryRow & { created_at: Date }>(
      `select id, event_id, seed, status, place, prize, xp, created_at from career_entries
        where user_id = $1 and status = 'finished' order by finished_at desc limit 10`,
      [userId],
    )
  ).rows.map((r) => ({ eventId: r.event_id, place: r.place, prize: r.prize, xp: r.xp }));
  return {
    career: {
      state,
      bowler: careerBowler(state),
      arsenal: await arsenal(db, userId),
      entry: await activeEntry(db, userId, playerName),
      events: EVENTS.map((ev) => ({ id: ev.id, blockedBy: canEnter(state, ev) })),
      offers: contractOffers(state, tierMinLevels()),
      recent,
    },
  };
}

export async function startCareer(pool: Pool, userId: string, styleId: string, hand: 'right' | 'left') {
  return transaction(pool, async (c) => {
    if (await loadState(c, userId)) throw new HttpError(409, 'You already have a career');
    await c.query(`insert into careers (user_id, state) values ($1, $2)`, [userId, JSON.stringify(newCareer(styleId, hand))]);
    for (const ballId of STARTER_BALLS) {
      await c.query(`insert into owned_balls (user_id, ball_id, layout, grit) values ($1, $2, $3, $4)`, [
        userId,
        ballId,
        JSON.stringify(DEFAULT_LAYOUT),
        getBall(ballId).grit,
      ]);
    }
  });
}

export async function spend(pool: Pool, userId: string, points: Partial<Attributes>) {
  return transaction(pool, async (c) => {
    const s = await requireState(c, userId, true);
    try {
      await saveState(c, userId, spendPoints(s, points));
    } catch (err) {
      throw new HttpError(422, (err as Error).message);
    }
  });
}

/**
 * Sets (or clears) the bowler's own measured release. Not while a career game
 * is in progress: the server checks every ball against the release the game
 * started with.
 */
export async function setRelease(pool: Pool, userId: string, release: Release | null) {
  return transaction(pool, async (c) => {
    const s = await requireState(c, userId, true);
    const busy = await c.query(
      `select 1 from games where owner_id = $1 and career_entry_id is not null and status = 'in_progress' limit 1`,
      [userId],
    );
    if (busy.rowCount) throw new HttpError(409, 'Finish the career game in progress first');
    await saveState(c, userId, { ...s, release });
  });
}

/** Charges money, or refuses if there isn't enough. */
async function charge(c: Db, userId: string, amount: number): Promise<CareerState> {
  const s = await requireState(c, userId, true);
  if (s.money < amount) throw new HttpError(422, `That costs $${amount}; you have $${s.money}`);
  const next = { ...s, money: s.money - amount };
  await saveState(c, userId, next);
  return next;
}

export async function buyBall(pool: Pool, userId: string, ballId: string, layout: Layout, grit?: number) {
  return transaction(pool, async (c) => {
    const owned = await arsenal(c, userId);
    if (owned.length >= MAX_ARSENAL) throw new HttpError(422, `Your bag holds ${MAX_ARSENAL} balls; sell one first`);
    // A sponsor's balls are cheaper for their staff.
    const s = await requireState(c, userId, true);
    await charge(c, userId, shopPrice(s, ballId, priceOf(ballId)));
    await c.query(`insert into owned_balls (user_id, ball_id, layout, grit) values ($1, $2, $3, $4)`, [
      userId,
      ballId,
      JSON.stringify(layout),
      grit ?? getBall(ballId).grit,
    ]);
  });
}

async function ownedBall(c: Db, userId: string, id: string) {
  const { rows } = await c.query<{ ball_id: string; soak: number }>(
    `select ball_id, soak from owned_balls where id = $1 and user_id = $2 for update`,
    [id, userId],
  );
  if (!rows[0]) throw new HttpError(404, 'Ball not found');
  return rows[0];
}

export async function resurface(pool: Pool, userId: string, id: string, grit: number) {
  return transaction(pool, async (c) => {
    await ownedBall(c, userId, id);
    await charge(c, userId, RESURFACE_COST);
    // A fresh surface; sanding also opens up the cover and lets some oil out.
    await c.query(`update owned_balls set grit = $2, games_on_cover = 0, soak = round((soak * 0.7)::numeric, 3) where id = $1`, [id, grit]);
  });
}

/** De-oiling: the pro shop draws most of the soaked-in oil back out of the cover. */
export async function deoil(pool: Pool, userId: string, id: string) {
  return transaction(pool, async (c) => {
    const b = await ownedBall(c, userId, id);
    await charge(c, userId, DEOIL_COST);
    await c.query(`update owned_balls set soak = $2 where id = $1`, [id, deoiled(Number(b.soak ?? 0))]);
  });
}

/**
 * After a game, the owned balls each bowler threw in it have one more game
 * on their surface and soak up a little more oil. Balls are matched by ball
 * and layout (what the throw says it was).
 */
export async function accrueWear(c: Db, gameId: string) {
  const { rows } = await c.query<{ user_id: string; throw: { ballId: string; equipment?: { layout?: Layout } } }>(
    `select p.user_id, r.throw from rolls r join game_players p on p.game_id = r.game_id and p.slot = r.slot
      where r.game_id = $1 and p.user_id is not null and r.throw is not null`,
    [gameId],
  );
  const used = new Map<string, { userId: string; ballId: string; layout: Layout }>();
  for (const r of rows) {
    const layout = r.throw.equipment?.layout;
    if (!layout) continue;
    used.set(`${r.user_id}|${r.throw.ballId}|${layout.pinToPapIn}|${layout.drillAngleDeg}`, {
      userId: r.user_id,
      ballId: r.throw.ballId,
      layout,
    });
  }
  for (const u of used.values()) {
    const owned = (
      await c.query<{ id: string; soak: number }>(
        `select id, soak from owned_balls where user_id = $1 and ball_id = $2
           and (layout->>'pinToPapIn')::float = $3 and (layout->>'drillAngleDeg')::float = $4
         order by created_at limit 1`,
        [u.userId, u.ballId, u.layout.pinToPapIn, u.layout.drillAngleDeg],
      )
    ).rows[0];
    if (!owned) continue;
    await c.query(`update owned_balls set games_on_cover = games_on_cover + 1, soak = $2 where id = $1`, [
      owned.id,
      soakAfterGame(Number(owned.soak), getBall(u.ballId).coverstock),
    ]);
  }
}

export async function redrill(pool: Pool, userId: string, id: string, layout: Layout) {
  return transaction(pool, async (c) => {
    await ownedBall(c, userId, id);
    await charge(c, userId, REDRILL_COST);
    await c.query(`update owned_balls set layout = $2 where id = $1`, [id, JSON.stringify(layout)]);
  });
}

/** Sells a ball back to the shop for a third of its price. */
export async function sellBall(pool: Pool, userId: string, id: string) {
  return transaction(pool, async (c) => {
    const ball = await ownedBall(c, userId, id);
    const s = await requireState(c, userId, true);
    if ((await arsenal(c, userId)).length <= 1) throw new HttpError(422, 'Keep at least one ball');
    await c.query(`delete from owned_balls where id = $1`, [id]);
    await saveState(c, userId, { ...s, money: s.money + Math.floor(priceOf(ball.ball_id) / 3) });
  });
}

export async function enterEvent(pool: Pool, userId: string, eventId: string) {
  const ev = getEvent(eventId);
  if (!ev) throw new HttpError(400, 'Unknown event');
  return transaction(pool, async (c) => {
    const s = await requireState(c, userId, true);
    const blocked = canEnter(s, ev);
    if (blocked) throw new HttpError(422, blocked);
    const active = await c.query(`select 1 from career_entries where user_id = $1 and status = 'active'`, [userId]);
    if (active.rowCount) throw new HttpError(409, 'Finish or withdraw from your current event first');
    await saveState(c, userId, { ...s, money: s.money - ev.entryFee });
    const { rows } = await c.query<{ id: string }>(
      `insert into career_entries (user_id, event_id, seed) values ($1, $2, $3) returning id`,
      [userId, ev.id, randomInt(1, 2 ** 31 - 1)],
    );
    return rows[0].id;
  });
}

export async function withdraw(pool: Pool, userId: string) {
  return transaction(pool, async (c) => {
    const { rows } = await c.query<{ id: string }>(
      `update career_entries set status = 'withdrawn', finished_at = now() where user_id = $1 and status = 'active' returning id`,
      [userId],
    );
    if (!rows[0]) throw new HttpError(404, 'No event in progress');
    await c.query(`update games set status = 'abandoned', updated_at = now() where career_entry_id = $1 and status = 'in_progress'`, [
      rows[0].id,
    ]);
  });
}

/** Starts the next game of the active event. Returns the new game's id. */
export async function startEventGame(pool: Pool, userId: string, playerName: string) {
  return transaction(pool, async (c) => {
    const s = await requireState(c, userId, true);
    const { rows } = await c.query<{ id: string; event_id: string; seed: string }>(
      `select id, event_id, seed from career_entries where user_id = $1 and status = 'active' for update`,
      [userId],
    );
    const entry = rows[0];
    if (!entry) throw new HttpError(404, 'Enter an event first');
    const ev = getEvent(entry.event_id)!;
    const games = (
      await c.query<{ status: string; score: number | null }>(
        `select g.status, p.score from games g join game_players p on p.game_id = g.id and p.slot = 0
          where g.career_entry_id = $1 and g.status <> 'abandoned' order by g.created_at`,
        [entry.id],
      )
    ).rows;
    if (games.some((g) => g.status === 'in_progress')) throw new HttpError(409, 'Finish the game in progress first');
    // Qualifying games, then (in a major, for the top five) one stepladder match at a time.
    const bowled = games.filter((g) => g.status === 'complete').map((g) => g.score!);
    if (!gamesStillToBowl(ev, Number(entry.seed), bowled)) throw new HttpError(409, 'All games of this event are bowled');
    const owned = await arsenal(c, userId);
    const { rows: g } = await c.query<{ id: string }>(
      `insert into games (owner_id, pattern_id, career_entry_id) values ($1, $2, $3) returning id`,
      [userId, ev.patternId, entry.id],
    );
    await c.query(
      `insert into game_players (game_id, slot, user_id, name, style_id, hand, ball_id, bumpers, release) values ($1, 0, $2, $3, $4, $5, $6, false, $7)`,
      [
        g[0].id,
        userId,
        playerName.slice(0, 16),
        s.styleId,
        s.hand,
        owned[0]?.ballId ?? 'house-plastic',
        s.release ? JSON.stringify(s.release) : null,
      ],
    );
    // Each event game is on its own lane of the centre.
    await c.query(`update games set lane = $2 where id = $1`, [g[0].id, careerLane(g[0].id)]);
    return g[0].id;
  });
}

/**
 * Called (inside the ball-saving transaction) when a game completes. Career
 * games earn XP; the last game of an event settles the event.
 */
export async function onGameComplete(c: Db, gameId: string, ownerId: string, stats: GameStats) {
  const { rows } = await c.query<{ career_entry_id: string | null }>(`select career_entry_id from games where id = $1`, [gameId]);
  const entryId = rows[0]?.career_entry_id;
  if (!entryId) return;
  let s = await requireState(c, ownerId, true);
  s = addXp(s, xpForGame(stats)).state;
  const { rows: er } = await c.query<{ event_id: string; seed: string; status: string }>(
    `select event_id, seed, status from career_entries where id = $1 for update`,
    [entryId],
  );
  const entry = er[0];
  const ev = getEvent(entry.event_id)!;
  const scores = (
    await c.query<{ score: number }>(
      `select p.score from games g join game_players p on p.game_id = g.id and p.slot = 0
        where g.career_entry_id = $1 and g.status = 'complete' order by g.created_at`,
      [entryId],
    )
  ).rows.map((r) => r.score);
  if (entry.status === 'active' && scores.length >= ev.games && !gamesStillToBowl(ev, Number(entry.seed), scores)) {
    const outcome = eventOutcome(ev, Number(entry.seed), scores);
    s = addXp(applyEventOutcome(s, ev, outcome), outcome.xp).state;
    if (s.contract) {
      // The sponsor pays if their ball was thrown (every throw of the event's games counts).
      const balls = (
        await c.query<{ ball: string }>(
          `select r.throw->>'ballId' as ball from rolls r join games g on g.id = r.game_id
            where g.career_entry_id = $1 and g.status = 'complete' and r.throw is not null`,
          [entryId],
        )
      ).rows.map((r) => r.ball);
      s = applyContractEvent(s, ev, outcome, balls, scores).state;
    }
    await c.query(`update career_entries set status = 'finished', finished_at = now(), place = $2, prize = $3, xp = $4 where id = $1`, [
      entryId,
      outcome.place,
      outcome.prize,
      outcome.xp,
    ]);
  }
  await saveState(c, ownerId, s);
}

/** Signs one of the contract offers on the table. */
export async function signOffer(pool: Pool, userId: string, offerId: string) {
  return transaction(pool, async (c) => {
    const s = await requireState(c, userId, true);
    let next: CareerState;
    try {
      next = signContract(s, offerId, tierMinLevels());
    } catch (e) {
      throw new HttpError(409, (e as Error).message);
    }
    await saveState(c, userId, next);
  });
}

/** Ends the contract early. */
export async function endContract(pool: Pool, userId: string) {
  return transaction(pool, async (c) => {
    const s = await requireState(c, userId, true);
    if (!s.contract) throw new HttpError(409, 'No contract to end');
    await saveState(c, userId, releaseContract(s));
  });
}
