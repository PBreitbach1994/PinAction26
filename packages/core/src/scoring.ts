import { PIN_NEIGHBOURS } from './lane';

/** One delivery. */
export interface Roll {
  /** Pins knocked down by this ball. */
  pins: number;
  /** Pin numbers (1..10) still standing after this ball. */
  standing: number[];
  /** First ball of a rack that left a split. */
  split?: boolean;
  /** Ball went into the gutter (before reaching the pins). */
  gutter?: boolean;
}

export interface Frame {
  rolls: Roll[];
}

export interface PlayerGame {
  frames: Frame[]; // up to 10
}

export const ALL_PINS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export function newGame(): PlayerGame {
  return { frames: [] };
}

/**
 * A split: the head pin is down and the standing pins form at least two groups
 * with a gap between them (e.g. the 7-10).
 */
export function isSplit(standing: number[]): boolean {
  if (standing.includes(1) || standing.length < 2) return false;
  const set = new Set(standing);
  const seen = new Set<number>();
  const stack = [standing[0]];
  while (stack.length) {
    const p = stack.pop()!;
    if (seen.has(p)) continue;
    seen.add(p);
    for (const n of PIN_NEIGHBOURS[p - 1]) if (set.has(n) && !seen.has(n)) stack.push(n);
  }
  return seen.size < standing.length;
}

function frameIsComplete(frame: Frame, index: number): boolean {
  const r = frame.rolls;
  if (index < 9) return r.length === 2 || (r.length === 1 && r[0].pins === 10);
  // 10th frame: three balls if there was a strike or a spare, otherwise two.
  if (r.length < 2) return false;
  if (r.length === 3) return true;
  return r[0].pins + r[1].pins < 10;
}

export function isGameComplete(game: PlayerGame): boolean {
  return game.frames.length === 10 && frameIsComplete(game.frames[9], 9);
}

/** The frame number (0-based) the next ball belongs to, or -1 when done. */
export function currentFrameIndex(game: PlayerGame): number {
  if (isGameComplete(game)) return -1;
  const last = game.frames.length - 1;
  if (last < 0) return 0;
  return frameIsComplete(game.frames[last], last) ? last + 1 : last;
}

/** How many frames are finished (0-10). */
export function framesDone(game: PlayerGame): number {
  const f = currentFrameIndex(game);
  return f < 0 ? 10 : f;
}

/**
 * The score after the first `frames` frames, counting only pins already
 * knocked down: a strike or spare still waiting for its bonus counts 10 (plus
 * whatever of the bonus has been bowled). Unlike totalScore it never waits, so
 * bowlers on the same frame compare fairly. For a finished game it is the score.
 */
export function scoreThrough(game: PlayerGame, frames = 10): number {
  const shown = game.frames.slice(0, frames);
  const rolls = shown.flatMap((f) => f.rolls.map((r) => r.pins));
  let i = 0;
  let sum = 0;
  shown.forEach((frame, f) => {
    const own = frame.rolls.reduce((a, r) => a + r.pins, 0);
    const next = i + frame.rolls.length;
    sum += own;
    if (f < 9 && own === 10) {
      sum += rolls[next] ?? 0;
      if (frame.rolls.length === 1) sum += rolls[next + 1] ?? 0;
    }
    i = next;
  });
  return sum;
}

/** The game as it stood after `frames` frames. */
export function gameThrough(game: PlayerGame, frames: number): PlayerGame {
  return { frames: game.frames.slice(0, frames) };
}

/**
 * Which pins should be standing for the next ball: a full rack, or the
 * leftovers from the previous ball of the frame.
 */
export function pinsForNextBall(game: PlayerGame): number[] {
  const fi = currentFrameIndex(game);
  if (fi < 0) return [];
  const frame = game.frames[fi];
  if (!frame || frame.rolls.length === 0) return [...ALL_PINS];
  const prev = frame.rolls[frame.rolls.length - 1];
  if (prev.standing.length === 0) return [...ALL_PINS]; // 10th frame after a strike/spare
  return [...prev.standing];
}

/** Whether the next ball is the first ball at a fresh rack. */
export function isFreshRack(game: PlayerGame): boolean {
  return pinsForNextBall(game).length === 10;
}

/** Records a ball. `standingBefore` must be the rack the ball was thrown at. */
export function addRoll(game: PlayerGame, standingBefore: number[], standingAfter: number[], gutter = false): Roll {
  const fi = currentFrameIndex(game);
  if (fi < 0) throw new Error('Game is already complete');
  if (!game.frames[fi]) game.frames[fi] = { rolls: [] };
  const after = standingAfter.filter((p) => standingBefore.includes(p)).sort((a, b) => a - b);
  const roll: Roll = {
    pins: standingBefore.length - after.length,
    standing: after,
    gutter: gutter || undefined,
  };
  if (standingBefore.length === 10 && isSplit(after)) roll.split = true;
  game.frames[fi].rolls.push(roll);
  return roll;
}

/** All rolls in order, used for bonus look-ahead. */
function flatRolls(game: PlayerGame): number[] {
  return game.frames.flatMap((f) => f.rolls.map((r) => r.pins));
}

/**
 * Running totals per frame. A frame's entry is null until it can be scored
 * (a strike waits for two more balls, a spare for one).
 */
export function frameTotals(game: PlayerGame): (number | null)[] {
  const rolls = flatRolls(game);
  const totals: (number | null)[] = [];
  let i = 0;
  let sum = 0;
  for (let f = 0; f < 10; f++) {
    const frame = game.frames[f];
    if (!frame || !frameIsComplete(frame, f)) {
      totals.push(null);
      continue;
    }
    let score: number | null;
    if (f === 9) {
      score = frame.rolls.reduce((a, r) => a + r.pins, 0);
    } else if (rolls[i] === 10) {
      score = rolls[i + 2] === undefined ? null : 10 + rolls[i + 1] + rolls[i + 2];
      i += 1;
    } else if (rolls[i] + rolls[i + 1] === 10) {
      score = rolls[i + 2] === undefined ? null : 10 + rolls[i + 2];
      i += 2;
    } else {
      score = rolls[i] + rolls[i + 1];
      i += 2;
    }
    if (score === null || totals.some((t) => t === null)) {
      totals.push(null);
      continue;
    }
    sum += score;
    totals.push(sum);
  }
  return totals;
}

export function totalScore(game: PlayerGame): number {
  const totals = frameTotals(game);
  let best = 0;
  for (const t of totals) if (t !== null) best = t;
  return best;
}

/**
 * The best score still possible from this point (assuming strikes from here on).
 */
export function maxPossibleScore(game: PlayerGame): number {
  const copy: PlayerGame = JSON.parse(JSON.stringify(game));
  let guard = 0;
  while (!isGameComplete(copy) && guard++ < 30) {
    const before = pinsForNextBall(copy);
    addRoll(copy, before, []);
  }
  return totalScore(copy);
}

export interface Mark {
  text: string;
  split?: boolean;
}

/** The symbols shown in each frame's boxes: X, /, -, digits, with split circles. */
export function frameMarks(game: PlayerGame, f: number): Mark[] {
  const frame = game.frames[f];
  if (!frame) return [];
  const marks: Mark[] = [];
  const r = frame.rolls;
  for (let i = 0; i < r.length; i++) {
    const roll = r[i];
    const rackFresh = i === 0 || (f === 9 && r[i - 1].standing.length === 0);
    let text: string;
    if (rackFresh && roll.pins === 10) text = 'X';
    else if (!rackFresh && roll.standing.length === 0) text = '/';
    else if (roll.pins === 0) text = '-';
    else text = String(roll.pins);
    marks.push({ text, split: roll.split });
  }
  return marks;
}

/** Consecutive strikes ending with the most recent ball (for "Turkey!" etc). */
export function strikeStreak(game: PlayerGame): number {
  let streak = 0;
  for (let f = 0; f < game.frames.length; f++) {
    const marks = frameMarks(game, f);
    for (const m of marks) streak = m.text === 'X' ? streak + 1 : 0;
  }
  return streak;
}

export interface GameStats {
  score: number;
  strikes: number;
  spares: number;
  /** Frames that ended without a mark. */
  opens: number;
  splits: number;
  splitsConverted: number;
  gutters: number;
  /** Balls thrown at a full rack (the denominator for strike percentage). */
  firstBalls: number;
  /** Percentage of first balls that were strikes. */
  strikePct: number;
}

/** Summary numbers for the results screen (and, later, career stats). */
export function gameStats(game: PlayerGame): GameStats {
  let strikes = 0;
  let spares = 0;
  let opens = 0;
  let splits = 0;
  let splitsConverted = 0;
  let gutters = 0;
  let firstBalls = 0;
  game.frames.forEach((frame, f) => {
    const marks = frameMarks(game, f);
    marks.forEach((m, i) => {
      const fresh = i === 0 || (f === 9 && frame.rolls[i - 1].standing.length === 0);
      if (fresh) firstBalls++;
      if (m.text === 'X') strikes++;
      if (m.text === '/') {
        spares++;
        if (frame.rolls[i - 1]?.split) splitsConverted++;
      }
      if (frame.rolls[i].split) splits++;
      if (frame.rolls[i].gutter) gutters++;
    });
    const complete = f < 9 ? frame.rolls.length === 2 || marks[0]?.text === 'X' : frame.rolls.length >= 2;
    if (complete && !marks.slice(0, 2).some((m) => m.text === 'X' || m.text === '/')) opens++;
  });
  return {
    score: totalScore(game),
    strikes,
    spares,
    opens,
    splits,
    splitsConverted,
    gutters,
    firstBalls,
    strikePct: firstBalls ? Math.round((strikes / firstBalls) * 100) : 0,
  };
}
