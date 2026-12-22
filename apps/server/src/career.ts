import { randomInt } from 'node:crypto';
import {
  addXp,
  applyEventOutcome,
  canEnterNow,
  getShoe,
  PART_PRICE,
  SHOE_COMPANY,
  shoesAllowed,
  advanceWeek,
  arsenalRule,
  ballAllowed,
  contractMidSeason,
  contractSeasonEnd,
  eventRivals,
  eventSeed,
  getCompany,
  normaliseCareer,
  normaliseContract,
  payFor,
  pointsTable,
  recordEventResult,
  setAge,
  tourAccess,
  TOUR_ORDER,
  type TourId,
  eventConditions,
  type EventContext,
  deoiled,
  soakAfterGame,
  wornGrit,
  careerBowler,
  DEFAULT_LAYOUT,
  eventOutcome,
  applyContractEvent,
  contractOffers,
  releaseContract,
  signContract,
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
  type EventDef,
  type GameStats,
  type Layout,
  type Release,
} from '@pinaction/core';
import { setLanes } from './lanes';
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

function normalise(s: CareerState): CareerState {
  return normaliseContract(normaliseCareer(s, () => randomInt(1, 2 ** 31 - 1)));
}

async function loadState(db: Db, userId: string, lock = false): Promise<CareerState | null> {
  const { rows } = await db.query<{ state: CareerState }>(`select state from careers where user_id = $1 ${lock ? 'for update' : ''}`, [
    userId,
  ]);
  const s = rows[0]?.state;
  if (!s) return null;
  const n = normalise(s);
  if (n === s) return s;
  // A career from before seasons (or an old contract): bring it up to date once. Only the first
  // update wins, so two requests at once agree on the career's seed.
  await db.query(`update careers set state = $2 where user_id = $1 and state = $3::jsonb`, [userId, JSON.stringify(n), JSON.stringify(s)]);
  const again = await db.query<{ state: CareerState }>(`select state from careers where user_id = $1`, [userId]);
  return again.rows[0].state;
}

/** The rival field for an entry (only entries made under seasons use the tour's rivals). */
function rivalsFor(state: CareerState, ev: EventDef, seed: number) {
  return seed === eventSeed(state, ev) ? eventRivals(state, ev) : undefined;
}

/** Moves to the next week, settling the season (and the contract's season) after the last one. */
function nextWeek(state: CareerState): CareerState {
  const r = advanceWeek(state);
  let s = r.state;
  if (r.seasonEnd) s = contractSeasonEnd(s, r.seasonEnd.awards, r.seasonEnd.record.season);
  return contractMidSeason(s);
}

async function requireState(db: Db, userId: string, lock = false): Promise<CareerState> {
  const s = await loadState(db, userId, lock);
  if (!s) throw new HttpError(404, 'Start a career first');
  return s;
}

async function saveState(db: Db, userId: string, state: CareerState) {
  await db.query(`update careers set state = $2, updated_at = now() where user_id = $1`, [userId, JSON.stringify(state)]);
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
async function activeEntry(db: Db, userId: string, playerName: string, state: CareerState) {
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
  const rivals = rivalsFor(state, ev, seed);
  const qualifying = scores.slice(0, ev.games);
  const ladder = stepladderFinal(ev, seed, qualifying, scores.slice(ev.games), rivals);
  return {
    id: e.id,
    eventId: e.event_id,
    gamesBowled: scores.length,
    gameInProgress: games.find((g) => g.status === 'in_progress')?.id ?? null,
    /** Qualifying standings (in a major, the top five go on to the stepladder). */
    standings: standings(ev, seed, playerName, qualifying, rivals),
    stillToBowl: gamesStillToBowl(ev, seed, scores, rivals),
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

/** What a game of a career event needs to work out its field: the event, and the games before this one. */
export async function eventContext(db: Db, userId: string, entryId: string, gameId: string): Promise<EventContext | null> {
  const e = (
    await db.query<{ event_id: string; seed: string }>(`select event_id, seed from career_entries where id = $1 and user_id = $2`, [
      entryId,
      userId,
    ])
  ).rows[0];
  const state = await loadState(db, userId);
  const ev = e && getEvent(e.event_id);
  if (!ev || !state) return null;
  const { rows } = await db.query<{ score: number }>(
    `select p.score from games g join game_players p on p.game_id = g.id and p.slot = 0
      where g.career_entry_id = $1 and g.status = 'complete' and g.id <> $2
        and g.created_at < (select created_at from games where id = $2) order by g.created_at`,
    [entryId, gameId],
  );
  const seed = Number(e.seed);
  return { eventId: ev.id, seed, bowled: rows.map((r) => r.score), rivals: rivalsFor(state, ev, seed) };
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
  const bag = await arsenal(db, userId);
  // The points races: the top ten, and where you are if lower.
  const points: Partial<
    Record<TourId, { rank: number; name: string; isPlayer: boolean; points: number; events: number; titles: number }[]>
  > = {};
  for (const tour of ['regional', 'national', 'senior'] as TourId[]) {
    if (tourAccess(state, tour) && !EVENTS.some((e) => e.tour === tour && state.season?.results[e.id])) continue;
    const table = pointsTable(state, tour, playerName).map((r, i) => ({ rank: i + 1, ...r }));
    const me = table.find((r) => r.isPlayer)!;
    points[tour] = me.rank <= 10 ? table.slice(0, 10) : [...table.slice(0, 10), me];
  }
  return {
    career: {
      state,
      bowler: careerBowler(state),
      arsenal: bag.map((b) => ({ ...b, allowed: ballAllowed(state.contract, b.ballId) })),
      entry: await activeEntry(db, userId, playerName, state),
      events: EVENTS.map((ev) => ({ id: ev.id, blockedBy: canEnterNow(state, ev) })),
      tours: TOUR_ORDER.map((id) => ({ id, blockedBy: tourAccess(state, id) })),
      points,
      offers: contractOffers(state),
      contractCompany: state.contract ? (getCompany(state.contract.companyId)?.name ?? null) : null,
      arsenalRule: arsenalRule(
        state.contract,
        bag.map((b) => b.ballId),
      ),
      recent,
      shoeRule: shoesAllowed(state.contract?.companyId, state.shoes?.wearing.shoeId ?? 'house'),
    },
  };
}

export async function startCareer(pool: Pool, userId: string, styleId: string, hand: 'right' | 'left', age?: number) {
  return transaction(pool, async (c) => {
    if (await loadState(c, userId)) throw new HttpError(409, 'You already have a career');
    let fresh = normalise(newCareer(styleId, hand));
    if (age !== undefined) fresh = setAge(fresh, age);
    await c.query(`insert into careers (user_id, state) values ($1, $2)`, [userId, JSON.stringify(fresh)]);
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
    // A sponsor's balls are at staff price, paid with staff credit first.
    const s = await requireState(c, userId, true);
    const { credit, cash } = payFor(s, ballId, priceOf(ballId));
    if (s.money < cash)
      throw new HttpError(422, `That costs $${cash}${credit ? ` after $${credit} staff credit` : ''}; you have $${s.money}`);
    await saveState(c, userId, { ...s, money: s.money - cash, staffCredit: (s.staffCredit ?? 0) - credit });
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
    const blocked = canEnterNow(s, ev);
    if (blocked) throw new HttpError(422, blocked);
    const rule = arsenalRule(
      s.contract,
      (await arsenal(c, userId)).map((b) => b.ballId),
    );
    if (rule) throw new HttpError(422, rule);
    const shoeRule = shoesAllowed(s.contract?.companyId, s.shoes?.wearing.shoeId ?? 'house');
    if (shoeRule) throw new HttpError(422, shoeRule);
    const active = await c.query(`select 1 from career_entries where user_id = $1 and status = 'active'`, [userId]);
    if (active.rowCount) throw new HttpError(409, 'Finish or withdraw from your current event first');
    await saveState(c, userId, { ...s, money: s.money - ev.entryFee });
    // The event's seed for this season (the same field and scores the points race uses).
    const { rows } = await c.query<{ id: string }>(
      `insert into career_entries (user_id, event_id, seed) values ($1, $2, $3) returning id`,
      [userId, ev.id, eventSeed(s, ev)],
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
      await c.query<{ id: string; status: string; score: number | null }>(
        `select g.id, g.status, p.score from games g join game_players p on p.game_id = g.id and p.slot = 0
          where g.career_entry_id = $1 and g.status <> 'abandoned' order by g.created_at`,
        [entry.id],
      )
    ).rows;
    if (games.some((g) => g.status === 'in_progress')) throw new HttpError(409, 'Finish the game in progress first');
    // Qualifying games, then (in a major, for the top five) one stepladder match at a time.
    const bowled = games.filter((g) => g.status === 'complete').map((g) => g.score!);
    const seed = Number(entry.seed);
    if (!gamesStillToBowl(ev, seed, bowled, rivalsFor(s, ev, seed))) throw new HttpError(409, 'All games of this event are bowled');
    // Start with the first ball the contract allows.
    const owned = (await arsenal(c, userId)).filter((b) => ballAllowed(s.contract, b.ballId));
    if (!owned.length) throw new HttpError(422, `Your contract: you need a ${getCompany(s.contract!.companyId)?.name} ball`);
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
    // Where the event has got to: on another pair in a tournament, still on the same one at league night.
    await setLanes(c, g[0].id, eventConditions(ev, seed, bowled, rivalsFor(s, ev, seed)), games.at(-1)?.id);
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
  const seed = Number(entry.seed);
  const rivals = rivalsFor(s, ev, seed);
  if (entry.status === 'active' && scores.length >= ev.games && !gamesStillToBowl(ev, seed, scores, rivals)) {
    const outcome = eventOutcome(ev, seed, scores, rivals);
    s = addXp(applyEventOutcome(s, ev, outcome), outcome.xp).state;
    // The season: the result counts for the points race; then on to next week.
    s = recordEventResult(s, ev, seed, scores, outcome);
    // The sponsor's incentives (the ball rule was kept throw by throw).
    s = applyContractEvent(s, ev, outcome, scores.slice(0, ev.games), scores.slice(ev.games)).state;
    s = nextWeek(s);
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
      next = signContract(s, offerId);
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

/** Skips the rest of this week (no event bowled, or after one). */
export async function skipWeek(pool: Pool, userId: string) {
  return transaction(pool, async (c) => {
    const s = await requireState(c, userId, true);
    const active = await c.query(`select 1 from career_entries where user_id = $1 and status = 'active'`, [userId]);
    if (active.rowCount) throw new HttpError(409, 'Finish or withdraw from your current event first');
    await saveState(c, userId, nextWeek(s));
  });
}

/** Sets the bowler's age once (careers from before ages). */
export async function chooseAge(pool: Pool, userId: string, age: number) {
  return transaction(pool, async (c) => {
    const s = await requireState(c, userId, true);
    try {
      await saveState(c, userId, setAge(s, age));
    } catch (e) {
      throw new HttpError(422, (e as Error).message);
    }
  });
}

/** May a career throw use this ball (the contract's brands only)? */
export async function contractAllows(c: Db, userId: string, ballId: string): Promise<string | null> {
  const s = await loadState(c, userId);
  if (!s?.contract || ballAllowed(s.contract, ballId)) return null;
  return `your contract allows only ${getCompany(s.contract.companyId)?.name} balls`;
}

/** A sponsor's shoes are at staff price (and staff credit pays first) for their staff. */
function shoePayment(s: CareerState, brand: string, list: number) {
  const staff = !!s.contract && SHOE_COMPANY[brand] === s.contract.companyId;
  const price = staff ? Math.round(list * (1 - s.contract!.discountPct / 100)) : list;
  const credit = staff ? Math.min(s.staffCredit ?? 0, price) : 0;
  const cash = price - credit;
  if (s.money < cash)
    throw new HttpError(422, `That costs $${cash}${credit ? ` after $${credit} staff credit` : ''}; you have $${s.money}`);
  return { ...s, money: s.money - cash, staffCredit: (s.staffCredit ?? 0) - credit };
}

/** Buys a pair of shoes (with the soles and heels that come in the box) and puts them on. */
export async function buyShoes(pool: Pool, userId: string, shoeId: string) {
  return transaction(pool, async (c) => {
    const s = await requireState(c, userId, true);
    const shoe = getShoe(shoeId);
    if (shoe.id !== shoeId) throw new HttpError(400, 'Unknown shoes');
    const owned = s.shoes!.owned;
    if (owned.some((o) => o.shoeId === shoeId)) throw new HttpError(409, 'You have these shoes already');
    const paid = shoePayment(s, shoe.brand, shoe.price);
    const entry = {
      shoeId,
      soleIds: shoe.soles.slice(0, shoe.included.soles).map((x) => x.id),
      heelIds: shoe.heels.slice(0, shoe.included.heels).map((x) => x.id),
    };
    await saveState(c, userId, {
      ...paid,
      shoes: { owned: [...owned, entry], wearing: { shoeId, soleId: entry.soleIds[0], heelId: entry.heelIds[0] } },
    });
  });
}

/** Buys another sole or heel for shoes you own. */
export async function buyShoePart(pool: Pool, userId: string, shoeId: string, partId: string) {
  return transaction(pool, async (c) => {
    const s = await requireState(c, userId, true);
    const shoe = getShoe(shoeId);
    const mine = s.shoes!.owned.find((o) => o.shoeId === shoeId);
    if (!mine || shoe.id !== shoeId) throw new HttpError(404, "You don't have those shoes");
    if (!shoe.interchangeable) throw new HttpError(422, `The ${shoe.name} has a fixed sole and heel`);
    const isSole = shoe.soles.some((x) => x.id === partId);
    const isHeel = shoe.heels.some((x) => x.id === partId);
    if (!isSole && !isHeel) throw new HttpError(400, "That part doesn't fit these shoes");
    if (mine.soleIds.includes(partId) || mine.heelIds.includes(partId)) throw new HttpError(409, 'You have that one already');
    const paid = shoePayment(s, shoe.brand, PART_PRICE);
    const owned = s.shoes!.owned.map((o) =>
      o.shoeId !== shoeId ? o : isSole ? { ...o, soleIds: [...o.soleIds, partId] } : { ...o, heelIds: [...o.heelIds, partId] },
    );
    await saveState(c, userId, { ...paid, shoes: { ...s.shoes!, owned } });
  });
}

/** Puts on shoes you own, with a sole and heel you have for them (between shots too). */
export async function wearShoes(pool: Pool, userId: string, f: { shoeId: string; soleId: string; heelId: string }) {
  return transaction(pool, async (c) => {
    const s = await requireState(c, userId, true);
    const mine = s.shoes!.owned.find((o) => o.shoeId === f.shoeId);
    if (!mine) throw new HttpError(404, "You don't have those shoes");
    if (!mine.soleIds.includes(f.soleId) || !mine.heelIds.includes(f.heelId)) throw new HttpError(422, "You don't have that sole or heel");
    await saveState(c, userId, { ...s, shoes: { ...s.shoes!, wearing: { ...f } } });
  });
}
