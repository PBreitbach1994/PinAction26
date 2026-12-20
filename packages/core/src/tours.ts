import {
  EVENTS,
  makeOpponents,
  opponentScores,
  standings,
  xpForLevel,
  type CareerState,
  type EventDef,
  type EventOutcome,
  type Opponent,
  type TourId,
} from './career';
import { hashSeed } from './random';
import { HOUSE_SHOES } from './shoes';

/**
 * Tours and seasons, as in real bowling.
 *
 * A career runs season by season. A season is SEASON_WEEKS weeks; each week
 * the bowler can bowl one event on a tour they can play (league night is
 * always on), or skip the week. Four tours:
 *
 *   Amateur   league nights, city and state events, the amateur nationals
 *   Regional  stops around the country's regions, then the Regional Players
 *             Invitational for the season's best (from level 6)
 *   National  tour stops, World Series patterns and majors, all with TV
 *             stepladder finals (from level 14, or earned by finishing top
 *             3 in regional points or winning the Invitational)
 *   Senior    for bowlers 50 and over
 *
 * Each tour has a field of named rivals for the season, so the same names
 * come up week after week; every event of the tour pays points by place,
 * whether you bowl it or not, and the points race decides Player of the Year
 * (and Rookie of the Year for a first season on a tour). At the end of a
 * season the bowler is a year older.
 *
 * Pure and deterministic (from the career's seed), so the server checks it.
 */

export const SEASON_WEEKS = 16;
export const TOUR_ORDER: TourId[] = ['amateur', 'regional', 'national', 'senior'];
export const TOURS: Record<TourId, { name: string; description: string }> = {
  amateur: { name: 'Amateur Tour', description: 'League nights, city and state events, and the national amateur championships.' },
  regional: {
    name: 'Regional Tour',
    description: "Regional stops around the country, then the Players Invitational for the season's best.",
  },
  national: { name: 'National Tour', description: 'Tour stops, the World Series and the majors, every one with a TV stepladder final.' },
  senior: { name: 'Senior Tour', description: 'For bowlers 50 and over: tour stops and the Senior Championship.' },
};
export const REGIONAL_LEVEL = 6;
export const NATIONAL_LEVEL = 14;
export const SENIOR_AGE = 50;
export const STARTING_AGE = 30;
export const MIN_AGE = 16;
export const MAX_AGE = 70;

/** Season points by finishing place (1st, 2nd, ...); outside these, none. */
export const POINTS_BY_PLACE = [100, 75, 60, 50, 45, 40, 36, 33, 30, 28, 26, 24, 22, 20, 18, 16];

const RIVAL_AVERAGE: Record<TourId, [number, number]> = {
  amateur: [150, 205],
  regional: [190, 226],
  national: [205, 238],
  senior: [190, 226],
};
const RIVAL_COUNT = 90;

export interface SeasonResult {
  seed: number;
  games: number[];
  place: number;
  field: number;
  prize: number;
}

export interface SeasonState {
  number: number;
  /** 1..SEASON_WEEKS */
  week: number;
  /** The week's event has been bowled (move on to the next week). */
  bowledThisWeek: boolean;
  /** Tour events bowled this season, by event id. */
  results: Record<string, SeasonResult>;
  earnings: number;
}

export interface SeasonRecord {
  season: number;
  age: number;
  awards: string[];
  ranks: Partial<Record<TourId, { rank: number; points: number; of: number }>>;
  titles: number;
  earnings: number;
}

/** Fills in the season fields for a career (new, or from before tours). */
export function normaliseCareer(state: CareerState, newSeed: () => number): CareerState {
  if (state.season && state.careerSeed !== undefined && state.age !== undefined && state.shoes) return state;
  return {
    ...state,
    careerSeed: state.careerSeed ?? newSeed(),
    age: state.age ?? STARTING_AGE,
    ageSet: state.ageSet ?? false,
    season: state.season ?? { number: 1, week: 1, bowledThisWeek: false, results: {}, earnings: 0 },
    tourSeasons: state.tourSeasons ?? {},
    titles: state.titles ?? {},
    majors: state.majors ?? 0,
    seasonHistory: state.seasonHistory ?? [],
    // Everyone starts in rental shoes.
    shoes: state.shoes ?? {
      owned: [{ shoeId: HOUSE_SHOES.shoeId, soleIds: [HOUSE_SHOES.soleId], heelIds: [HOUSE_SHOES.heelId] }],
      wearing: { ...HOUSE_SHOES },
    },
  };
}

function season(state: CareerState): SeasonState {
  if (!state.season) throw new Error('Career has no season (normaliseCareer first)');
  return state.season;
}

/** Can this career play this tour? Returns the reason if not. */
export function tourAccess(state: CareerState, tour: TourId): string | null {
  if (tour === 'amateur') return null;
  if (tour === 'senior') return (state.age ?? 0) >= SENIOR_AGE ? null : `The Senior Tour is for bowlers ${SENIOR_AGE} and over`;
  if (tour === 'regional') return state.level >= REGIONAL_LEVEL ? null : `Reach level ${REGIONAL_LEVEL} for the Regional Tour`;
  return state.level >= NATIONAL_LEVEL || state.nationalCard
    ? null
    : `Reach level ${NATIONAL_LEVEL}, or earn a national card (top 3 in regional points, or win the Regional Players Invitational)`;
}

/** The seed of an event this season (the same whether you bowl it or not, so the points race is fixed). */
export function eventSeed(state: CareerState, ev: EventDef): number {
  const s = season(state);
  return hashSeed(`${state.careerSeed}:${s.number}:${ev.id}${ev.week === 'weekly' ? `:${s.week}` : ''}`);
}

/** The tour's bowlers this season (events draw their fields from these). */
export function tourRivals(state: CareerState, tour: TourId, seasonNumber = season(state).number): Opponent[] {
  return makeOpponents(hashSeed(`${state.careerSeed}:${seasonNumber}:${tour}`), RIVAL_COUNT, RIVAL_AVERAGE[tour]);
}

/** The rival field for an event (tour points events), or undefined for local events (their own fields). */
export function eventRivals(state: CareerState, ev: EventDef): Opponent[] | undefined {
  return ev.points ? tourRivals(state, ev.tour) : undefined;
}

export function eventsThisWeek(state: CareerState): EventDef[] {
  const w = season(state).week;
  return EVENTS.filter((e) => e.week === 'weekly' || e.week === w);
}

/** Has the bowler earned their way into an invitational? */
export function qualifies(state: CareerState, ev: EventDef): string | null {
  if (!ev.invitational) return null;
  const s = season(state);
  if (ev.invitational === 'regional-finale') {
    const title = EVENTS.some((e) => e.tour === 'regional' && s.results[e.id]?.place === 1);
    const table = pointsTable(state, 'regional');
    const rank = table.findIndex((r) => r.isPlayer && r.points > 0) + 1;
    return title || (rank > 0 && rank <= 16) ? null : 'For regional title winners and the top 16 in regional points this season';
  }
  const titles = state.titles?.national ?? 0;
  const rank = pointsTable(state, 'national').findIndex((r) => r.isPlayer && r.points > 0) + 1;
  return titles > 0 || (rank > 0 && rank <= 8) ? null : 'For national title winners (or the top 8 in national points this season)';
}

/** Why the bowler can't enter this event now, or null. */
export function canEnterNow(state: CareerState, ev: EventDef): string | null {
  const s = season(state);
  if (ev.week !== 'weekly' && ev.week !== s.week)
    return ev.week < s.week ? `Held in week ${ev.week} (this season it's done)` : `Held in week ${ev.week}`;
  if (s.bowledThisWeek) return "You've bowled this week: move on to next week";
  const tour = tourAccess(state, ev.tour);
  if (tour) return tour;
  if (state.level < ev.minLevel) return `Reach level ${ev.minLevel} to enter`;
  const q = qualifies(state, ev);
  if (q) return q;
  if (state.money < ev.entryFee) return `Entry costs $${ev.entryFee}`;
  return null;
}

/** Events of a tour held so far this season (bowled, or their week has passed). */
function heldEvents(state: CareerState, tour: TourId): EventDef[] {
  const s = season(state);
  return EVENTS.filter(
    (e) => e.tour === tour && e.points && e.week !== 'weekly' && (e.week < s.week || (e.week === s.week && s.results[e.id])),
  );
}

export interface PointsRow {
  name: string;
  isPlayer: boolean;
  points: number;
  events: number;
  titles: number;
}

/**
 * The season's points race on a tour: every held event pays points by place,
 * to the player (where they bowled) and to the rivals (always).
 */
export function pointsTable(state: CareerState, tour: TourId, playerName = 'You'): PointsRow[] {
  const s = season(state);
  const rows = new Map<string, PointsRow>();
  const row = (name: string, isPlayer: boolean) => {
    const key = isPlayer ? '\u0000you' : name;
    if (!rows.has(key)) rows.set(key, { name: isPlayer ? playerName : name, isPlayer, points: 0, events: 0, titles: 0 });
    return rows.get(key)!;
  };
  row(playerName, true);
  const rivals = tourRivals(state, tour);
  for (const ev of heldEvents(state, tour)) {
    const res = s.results[ev.id];
    let order: { name: string; isPlayer: boolean }[];
    if (res) {
      // The field as it finished with the player in it: qualifying order, the player at their final place.
      const others = standings(ev, res.seed, playerName, res.games.slice(0, ev.games), rivals).filter((r) => !r.isPlayer);
      order = [...others];
      order.splice(Math.min(res.place - 1, order.length), 0, { name: playerName, isPlayer: true });
    } else {
      order = opponentScores(ev, eventSeed(state, ev), rivals)
        .map(({ opponent, games }) => ({ name: opponent.name, total: games.reduce((a, b) => a + b, 0) }))
        .sort((a, b) => b.total - a.total)
        .map((r) => ({ name: r.name, isPlayer: false }));
    }
    order.forEach((r, i) => {
      const p = row(r.name, r.isPlayer);
      p.events++;
      p.points += POINTS_BY_PLACE[i] ?? 0;
      if (i === 0) p.titles++;
    });
  }
  return [...rows.values()].sort((a, b) => b.points - a.points || b.titles - a.titles || Number(b.isPlayer) - Number(a.isPlayer));
}

/** Records a finished event in the season (title counts, earnings), and moves on to the next week. */
export function recordEventResult(state: CareerState, ev: EventDef, seed: number, games: number[], outcome: EventOutcome): CareerState {
  const s = season(state);
  const results =
    ev.week === 'weekly'
      ? s.results
      : { ...s.results, [ev.id]: { seed, games, place: outcome.place, field: outcome.field, prize: outcome.prize } };
  const won = outcome.place === 1;
  const next: CareerState = {
    ...state,
    titles: won && ev.tour !== 'amateur' ? { ...state.titles, [ev.tour]: (state.titles?.[ev.tour] ?? 0) + 1 } : state.titles,
    majors: (state.majors ?? 0) + (won && ev.major ? 1 : 0),
    // Winning the Regional Players Invitational earns a national card.
    nationalCard: state.nationalCard || (won && ev.invitational === 'regional-finale'),
    season: { ...s, results, bowledThisWeek: true, earnings: s.earnings + outcome.prize },
  };
  return next;
}

export interface SeasonEnd {
  state: CareerState;
  record: SeasonRecord;
  /** Award ids for sponsors' incentives: `${tour}:poy` or `${tour}:roy`. */
  awards: { tour: TourId; kind: 'poy' | 'roy' }[];
}

/**
 * Moves on to the next week; after the last week, the season ends: points
 * races are settled (Player and Rookie of the Year, a national card for the
 * top 3 regional bowlers), the bowler turns a year older and a new season
 * starts.
 */
export function advanceWeek(state: CareerState): { state: CareerState; seasonEnd: SeasonEnd | null } {
  const s = season(state);
  if (s.week < SEASON_WEEKS) return { state: { ...state, season: { ...s, week: s.week + 1, bowledThisWeek: false } }, seasonEnd: null };
  // The last week is over: settle the season (every event has been held).
  const done: CareerState = { ...state, season: { ...s, week: SEASON_WEEKS + 1 } };
  const ranks: SeasonRecord['ranks'] = {};
  const awards: SeasonEnd['awards'] = [];
  const awardNames: string[] = [];
  let nationalCard = state.nationalCard ?? false;
  let xp = 0;
  const tourSeasons = { ...state.tourSeasons };
  for (const tour of ['regional', 'national', 'senior'] as TourId[]) {
    const bowled = EVENTS.filter((e) => e.tour === tour && s.results[e.id]).length;
    if (!bowled) continue;
    const table = pointsTable(done, tour);
    const rank = table.findIndex((r) => r.isPlayer) + 1;
    ranks[tour] = { rank, points: table[rank - 1].points, of: table.length };
    const rookie = (state.tourSeasons?.[tour] ?? 0) === 0;
    tourSeasons[tour] = (tourSeasons[tour] ?? 0) + 1;
    if (rank === 1 && bowled >= 3) {
      awards.push({ tour, kind: 'poy' });
      awardNames.push(`${TOURS[tour].name} Player of the Year`);
      xp += 600;
    }
    if (rookie && rank <= 10) {
      awards.push({ tour, kind: 'roy' });
      awardNames.push(`${TOURS[tour].name} Rookie of the Year`);
      xp += 250;
    }
    if (tour === 'regional' && rank <= 3 && !nationalCard) {
      nationalCard = true;
      awardNames.push('National tour card (top 3 in regional points)');
    }
  }
  const titles = Object.values(s.results).filter((r) => r.place === 1).length;
  const record: SeasonRecord = {
    season: s.number,
    age: state.age ?? STARTING_AGE,
    awards: awardNames,
    ranks,
    titles,
    earnings: s.earnings,
  };
  let next: CareerState = {
    ...state,
    age: (state.age ?? STARTING_AGE) + 1,
    nationalCard,
    tourSeasons,
    seasonHistory: [record, ...(state.seasonHistory ?? [])].slice(0, 30),
    season: { number: s.number + 1, week: 1, bowledThisWeek: false, results: {}, earnings: 0 },
  };
  if (xp) next = { ...next, xp: next.xp + xp };
  // Level-ups from the award XP happen through addXp on the server's next save; keep xp within the level here.
  while (next.xp >= xpForLevel(next.level) && next.level < 60) {
    next = { ...next, xp: next.xp - xpForLevel(next.level), level: next.level + 1, unspentPoints: next.unspentPoints + 3 };
  }
  return { state: next, seasonEnd: { state: next, record, awards } };
}

/** Sets the bowler's age (once, for careers from before ages). */
export function setAge(state: CareerState, age: number): CareerState {
  if (state.ageSet) throw new Error('Your age is already set');
  if (!Number.isInteger(age) || age < MIN_AGE || age > MAX_AGE) throw new Error(`Age must be ${MIN_AGE} to ${MAX_AGE}`);
  return { ...state, age, ageSet: true };
}
