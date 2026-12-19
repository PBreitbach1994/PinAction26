import { describe, expect, it } from 'vitest';
import { addRoll, gameHonors, gameReport, newGame, pinsForNextBall, seriesHonor, type PlayerGame } from '../src';

/** Builds a game from what each ball leaves standing ([] = all down). */
function bowl(balls: number[][]): PlayerGame {
  const g = newGame();
  for (const after of balls) addRoll(g, pinsForNextBall(g), after);
  return g;
}
const X: number[] = [];
const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

describe('honor scores', () => {
  it('a 300 game', () => {
    const r = gameReport(bowl(Array(12).fill(X)));
    expect(r).toMatchObject({ score: 300, strikes: 12, longestStreak: 12, firstBalls: 12, clean: true, openFrames: 0 });
    expect(gameHonors(r)).toEqual(['perfect']);
  });

  it('a 299 (eleven, then nine) is near-perfect and 11 in a row', () => {
    const r = gameReport(bowl([...Array(11).fill(X), [10]]));
    expect(r.score).toBe(299);
    expect(gameHonors(r)).toEqual(['near-perfect', 'eleven-in-a-row']);
  });

  it('eleven in a row from the 2nd frame, after a spare', () => {
    // Frame 1: 9 then spare; then 11 strikes = 290.
    const r = gameReport(bowl([[10], X, ...Array(11).fill(X)]));
    expect(r.score).toBe(290);
    expect(r.longestStreak).toBe(11);
    expect(gameHonors(r)).toEqual(['eleven-in-a-row']);
    expect(r).toMatchObject({ spareChances: 1, sparesMade: 1, singlePinChances: 1, singlePinMade: 1, clean: true });
  });

  it('the 7-10 and the Big Four, made and missed; splits; open frames', () => {
    const g = bowl([
      [7, 10],
      X, // 7-10 converted
      [4, 6, 7, 10],
      [7], // Big Four missed (left the 7)
      [10],
      [10], // single pin missed: open
      ...Array(6)
        .fill([ALL.slice(1), ALL.slice(1)])
        .flat(), // head pin only, then nothing: opens
      ALL.slice(1),
      ALL.slice(1), // 10th: open
    ]);
    const r = gameReport(g);
    expect(r.sevenTen).toEqual({ left: 1, made: 1 });
    expect(r.bigFour).toEqual({ left: 1, made: 0 });
    expect(r.splitChances).toBe(2);
    expect(r.splitsMade).toBe(1);
    expect(r.singlePinChances).toBe(1);
    expect(r.singlePinMade).toBe(0);
    expect(r.openFrames).toBe(9);
    expect(r.clean).toBe(false);
    expect(gameHonors(r)).toEqual(['seven-ten']);
    expect(r.leaves['7-10']).toEqual({ left: 1, made: 1 });
    expect(r.leaves['4-6-7-10']).toEqual({ left: 1, made: 0 });
    expect(r.leaves['10']).toEqual({ left: 1, made: 0 });
  });

  it('10th frame: strike then spare is a clean frame; a three-game set of 800 or 700', () => {
    const r = gameReport(bowl([...Array(9).fill(X), X, [3], X]));
    expect(r).toMatchObject({ strikes: 10, spareChances: 1, sparesMade: 1, openFrames: 0, clean: true });
    expect(seriesHonor(800)).toBe('series-800');
    expect(seriesHonor(745)).toBe('series-700');
    expect(seriesHonor(699)).toBeNull();
  });
});
