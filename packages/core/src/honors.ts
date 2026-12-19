import { isGameComplete, totalScore, type PlayerGame } from './scoring';

/**
 * Honor scores and the deeper per-game numbers behind a bowler's stats:
 * spare conversion (single pins, splits, the 7-10...), clean games and
 * strike streaks. Everything is worked out from the balls themselves, so a
 * game counts whenever it was bowled.
 */
export interface GameReport {
  score: number;
  strikes: number;
  /** Balls thrown at a full rack. */
  firstBalls: number;
  /** Most strikes in a row in this game. */
  longestStreak: number;
  spareChances: number;
  sparesMade: number;
  singlePinChances: number;
  singlePinMade: number;
  splitChances: number;
  splitsMade: number;
  sevenTen: { left: number; made: number };
  bigFour: { left: number; made: number };
  openFrames: number;
  /** Every spare leave faced, by its pins ("3-6-10"): times left and made. */
  leaves: Record<string, { left: number; made: number }>;
  /** No open frames: every frame a strike or a spare. */
  clean: boolean;
}

const same = (a: number[], b: number[]) => a.length === b.length && [...a].sort((x, y) => x - y).every((v, i) => v === b[i]);

export function gameReport(game: PlayerGame): GameReport {
  const r: GameReport = {
    score: totalScore(game),
    strikes: 0,
    firstBalls: 0,
    longestStreak: 0,
    spareChances: 0,
    sparesMade: 0,
    singlePinChances: 0,
    singlePinMade: 0,
    splitChances: 0,
    splitsMade: 0,
    sevenTen: { left: 0, made: 0 },
    bigFour: { left: 0, made: 0 },
    openFrames: 0,
    leaves: {},
    clean: false,
  };
  let streak = 0;
  game.frames.forEach((frame, f) => {
    let fresh = true;
    let leave: { standing: number[]; split: boolean } | null = null;
    let marked = false;
    frame.rolls.forEach((roll, i) => {
      if (fresh) {
        r.firstBalls++;
        if (roll.standing.length === 0) {
          r.strikes++;
          streak++;
          r.longestStreak = Math.max(r.longestStreak, streak);
          if (i === 0) marked = true;
          // In the 10th frame a strike gives a fresh rack.
          fresh = true;
          leave = null;
        } else {
          streak = 0;
          leave = { standing: roll.standing, split: !!roll.split };
          fresh = false;
        }
        return;
      }
      // A ball at a leave: a spare chance.
      const l = leave!;
      const made = roll.standing.length === 0;
      r.spareChances++;
      if (made) r.sparesMade++;
      if (l.standing.length === 1) {
        r.singlePinChances++;
        if (made) r.singlePinMade++;
      }
      if (l.split) {
        r.splitChances++;
        if (made) r.splitsMade++;
      }
      const key = [...l.standing].sort((a, b) => a - b).join('-');
      const tally = (r.leaves[key] ??= { left: 0, made: 0 });
      tally.left++;
      if (made) tally.made++;
      if (same(l.standing, [7, 10])) {
        r.sevenTen.left++;
        if (made) r.sevenTen.made++;
      }
      if (same(l.standing, [4, 6, 7, 10])) {
        r.bigFour.left++;
        if (made) r.bigFour.made++;
      }
      if (i === 1 && made) marked = true;
      streak = 0;
      fresh = true;
      leave = null;
    });
    if (frame.rolls.length && !marked && (f < 9 ? frame.rolls.length === 2 : frame.rolls.length >= 2)) r.openFrames++;
  });
  r.clean = isGameComplete(game) && r.openFrames === 0;
  return r;
}

export type HonorId =
  'perfect' | 'near-perfect' | 'eleven-in-a-row' | 'series-800' | 'series-700' | 'seven-ten' | 'big-four' | 'first-200' | 'first-250';

export interface HonorInfo {
  name: string;
  description: string;
  /** Honor scores proper; the rest are milestones. */
  kind: 'honor' | 'milestone';
}

export const HONORS: Record<HonorId, HonorInfo> = {
  perfect: { name: '300 game', description: 'Twelve strikes in a row: a perfect game.', kind: 'honor' },
  'near-perfect': { name: '299 / 298', description: 'Eleven strikes and a 9 or 8 on the last ball.', kind: 'honor' },
  'eleven-in-a-row': { name: '11 in a row', description: 'Eleven strikes in a row in one game (short of 300).', kind: 'honor' },
  'series-800': { name: '800 series', description: '800 or more over a three-game set.', kind: 'honor' },
  'series-700': { name: '700 series', description: '700 to 799 over a three-game set.', kind: 'honor' },
  'seven-ten': { name: '7-10 converted', description: 'Picked up the 7-10 split.', kind: 'honor' },
  'big-four': { name: 'Big Four converted', description: 'Picked up the 4-6-7-10 split.', kind: 'honor' },
  'first-200': { name: 'First 200 game', description: 'Your first game of 200 or more.', kind: 'milestone' },
  'first-250': { name: 'First 250 game', description: 'Your first game of 250 or more.', kind: 'milestone' },
};

/** The honors one game earns on its own (series and "first" milestones need the whole history). */
export function gameHonors(rep: GameReport): HonorId[] {
  const out: HonorId[] = [];
  if (rep.score === 300) out.push('perfect');
  else if (rep.score >= 298) out.push('near-perfect');
  if (rep.score < 300 && rep.longestStreak >= 11) out.push('eleven-in-a-row');
  if (rep.sevenTen.made) out.push('seven-ten');
  if (rep.bigFour.made) out.push('big-four');
  return out;
}

/** A three-game set's honor, if any. */
export function seriesHonor(total: number): HonorId | null {
  return total >= 800 ? 'series-800' : total >= 700 ? 'series-700' : null;
}
