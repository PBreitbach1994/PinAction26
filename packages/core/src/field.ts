import { getEvent, ladderOpponentGame, LADDER_SIZE, opponentGames, stepladderFinal, type Opponent } from './career';
import { framesDone, gameThrough, scoreThrough, type PlayerGame } from './scoring';

/**
 * The rest of the field while you bowl: how everyone stands frame by frame.
 * Rivals are always shown through the frame you have finished, never ahead.
 */

/** What a career game belongs to: enough to work out the field on any device. */
export interface EventContext {
  eventId: string;
  seed: number;
  /** Games of this event finished before this one (qualifying, then stepladder matches). */
  bowled: number[];
  /** The tour's bowlers, when the event draws its field from them. */
  rivals?: Opponent[];
}

export interface FieldRival {
  name: string;
  /** Pinfall brought into this game (earlier games, or handicap). */
  before: number;
  /** Their game; it may hold more frames than are shown yet. */
  game: PlayerGame;
}

/** The bowlers you are up against in this game. */
export interface Field {
  /** Qualifying (a table) or a match (their scoresheet beside yours). */
  kind: 'standings' | 'match';
  /** e.g. "Game 2 of 4" or "Title match". */
  title: string;
  /** Your pinfall brought into this game. */
  before: number;
  rivals: FieldRival[];
  /** Places that go through to the final (0: none). */
  cut: number;
  /** A tie goes to you (you qualified higher; standings ties are always yours). */
  tieToMe: boolean;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** The field for a career event game. Null if the event is unknown or over. */
export function eventField(c: EventContext): Field | null {
  const ev = getEvent(c.eventId);
  if (!ev) return null;
  const n = c.bowled.length;
  const field = opponentGames(ev, c.seed, c.rivals);
  if (n < ev.games)
    return {
      kind: 'standings',
      title: `${ev.stepladder ? 'Qualifying game' : 'Game'} ${n + 1} of ${ev.games}`,
      before: sum(c.bowled),
      rivals: field.map(({ opponent, games }) => ({
        name: opponent.name,
        before: sum(games.slice(0, n).map((g) => scoreThrough(g))),
        game: games[n],
      })),
      cut: ev.stepladder ? LADDER_SIZE : 0,
      tieToMe: true,
    };
  const ladder = stepladderFinal(ev, c.seed, c.bowled.slice(0, ev.games), c.bowled.slice(ev.games), c.rivals);
  const match = ladder?.playerToBowl ? ladder.matches.find((m) => !m.winner && m.a) : undefined;
  if (!match?.a) return null;
  const [me, them] = match.a.isPlayer ? [match.a, match.b] : [match.b, match.a];
  const average = field.find((f) => f.opponent.name === them.name)?.opponent.average ?? ev.opponentAverage[0];
  return {
    kind: 'match',
    title: match.name,
    before: 0,
    rivals: [{ name: them.name, before: 0, game: ladderOpponentGame(c.seed, match.round, them.name, average) }],
    cut: 0,
    tieToMe: me.seed < them.seed,
  };
}

export interface FieldRow {
  place: number;
  name: string;
  isMe: boolean;
  /** This game so far. */
  score: number;
  /** With everything brought in. */
  total: number;
  /** Frames counted in `score`. */
  thru: number;
}

/** Everyone's position after the last frame I finished. */
export function liveStandings(field: Field, myName: string, myGame: PlayerGame): FieldRow[] {
  const frames = framesDone(myGame);
  const row = (name: string, isMe: boolean, before: number, game: PlayerGame): FieldRow => {
    const thru = Math.min(frames, framesDone(game));
    const score = scoreThrough(game, thru);
    return { place: 0, name, isMe, score, total: before + score, thru };
  };
  const rows = [row(myName, true, field.before, myGame), ...field.rivals.map((r) => row(r.name, false, r.before, r.game))];
  rows.sort((a, b) => b.total - a.total || (field.tieToMe ? 1 : -1) * (Number(b.isMe) - Number(a.isMe)));
  return rows.map((r, i) => ({ ...r, place: i + 1 }));
}

/** A rival's scoresheet through the last frame I finished. */
export function rivalSheet(rival: FieldRival, myGame: PlayerGame): PlayerGame {
  return gameThrough(rival.game, framesDone(myGame));
}
