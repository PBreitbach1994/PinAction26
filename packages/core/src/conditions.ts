import { stepladderFinal, type EventDef, type Opponent } from './career';
import { bowlersOnPair, pairLane, type LaneTraffic } from './traffic';
import { hashSeed } from './random';

/** Where a game is bowled, and the state of the lanes. */
export interface GameConditions {
  /** The first (odd) lane of the pair. */
  lane: number;
  traffic: LaneTraffic;
  /**
   * The bowler stays on the pair they just bowled on, with no fresh oil in
   * between, so the exact oil of their last game carries over.
   */
  staysOnPair: boolean;
}

/**
 * The lanes for the next game of a career event, after the player has bowled
 * `games` (qualifying, then any stepladder matches).
 *
 *  - League night: one pair all night, with the same oil getting older.
 *  - Tournaments: everyone moves to another pair each game, onto oil that
 *    other groups have been bowling on since the start of the event.
 *  - Stepladder finals: one pair, freshly oiled for the final, with just the
 *    two finalists on it; each match wears it further.
 */
export function eventConditions(ev: EventDef, seed: number, games: number[], rivals?: Opponent[]): GameConditions {
  const key = `${ev.id}:${seed}`;
  const n = games.length;
  if (n >= ev.games) {
    const ladder = stepladderFinal(ev, seed, games.slice(0, ev.games), games.slice(ev.games), rivals);
    const round = ladder?.matches.find((m) => !m.winner)?.round ?? 1;
    return {
      lane: pairLane(`${key}:final`),
      traffic: { seed: hashSeed(`${key}:final`), bowlers: 2, gamesBefore: round - 1 },
      // Once in the ladder, you bowl every match until you lose.
      staysOnPair: n > ev.games,
    };
  }
  const league = ev.week === 'weekly';
  return {
    lane: pairLane(key, league ? 0 : n),
    traffic: { seed: hashSeed(`${key}:oil`), bowlers: bowlersOnPair(key, ev.field + 1), gamesBefore: n },
    staysOnPair: league && n > 0,
  };
}

/**
 * The lanes for an online game that bowlers play in their own time. The key
 * is what they share (a tournament round, a league week, a duel), so everyone
 * in it gets the same pair in the same state.
 */
export function sharedConditions(key: string, opts: { gamesBefore?: number; headToHead?: boolean } = {}): GameConditions {
  return {
    lane: pairLane(key),
    traffic: {
      seed: hashSeed(`${key}:oil`),
      bowlers: opts.headToHead ? 2 : bowlersOnPair(key),
      gamesBefore: opts.gamesBefore ?? 0,
    },
    staysOnPair: false,
  };
}
