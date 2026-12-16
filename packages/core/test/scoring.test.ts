import { describe, expect, it } from 'vitest';
import {
  addRoll,
  ALL_PINS,
  frameMarks,
  frameTotals,
  gameStats,
  isGameComplete,
  isSplit,
  maxPossibleScore,
  newGame,
  pinsForNextBall,
  strikeStreak,
  totalScore,
} from '../src/scoring';

/** Bowls a sequence of pin counts, knocking down the lowest-numbered standing pins. */
function bowl(seq: number[]) {
  const g = newGame();
  for (const n of seq) {
    const before = pinsForNextBall(g);
    addRoll(g, before, before.slice(n));
  }
  return g;
}

describe('scoring', () => {
  it('perfect game is 300', () => {
    const g = bowl(Array(12).fill(10));
    expect(isGameComplete(g)).toBe(true);
    expect(totalScore(g)).toBe(300);
    expect(strikeStreak(g)).toBe(12);
  });

  it('all spares 5/5 with a 5 fill ball is 150', () => {
    const g = bowl(Array(21).fill(5));
    expect(isGameComplete(g)).toBe(true);
    expect(totalScore(g)).toBe(150);
  });

  it('all nines is 90', () => {
    const g = bowl(Array.from({ length: 10 }).flatMap(() => [9, 0]));
    expect(totalScore(g)).toBe(90);
    expect(frameMarks(g, 0).map((m) => m.text)).toEqual(['9', '-']);
  });

  it('gutter game is 0', () => {
    const g = bowl(Array(20).fill(0));
    expect(isGameComplete(g)).toBe(true);
    expect(totalScore(g)).toBe(0);
  });

  it('handles a typical game', () => {
    // X, 7/, 9-, X, X, X, 8/, 9/, X, X 8 1
    const g = bowl([10, 7, 3, 9, 0, 10, 10, 10, 8, 2, 9, 1, 10, 10, 8, 1]);
    expect(frameTotals(g)).toEqual([20, 39, 48, 78, 106, 126, 145, 165, 193, 212]);
  });

  it('defers strike scores until bonus balls are thrown', () => {
    const g = bowl([10, 10]);
    expect(frameTotals(g).slice(0, 2)).toEqual([null, null]);
    expect(maxPossibleScore(g)).toBe(300);
  });

  it('10th frame marks', () => {
    const g = bowl([...Array(18).fill(0), 10, 7, 3]);
    expect(frameMarks(g, 9).map((m) => m.text)).toEqual(['X', '7', '/']);
    expect(isGameComplete(g)).toBe(true);
    const g2 = bowl([...Array(18).fill(0), 3, 7, 10]);
    expect(frameMarks(g2, 9).map((m) => m.text)).toEqual(['3', '/', 'X']);
    expect(totalScore(g2)).toBe(20);
  });

  it('resets the rack in the 10th after a strike', () => {
    const g = bowl([...Array(18).fill(0), 10]);
    expect(pinsForNextBall(g)).toEqual(ALL_PINS);
  });

  it('detects splits', () => {
    expect(isSplit([7, 10])).toBe(true);
    expect(isSplit([4, 6, 7, 10])).toBe(true);
    expect(isSplit([5, 7])).toBe(true);
    expect(isSplit([2, 4, 5, 8])).toBe(false);
    expect(isSplit([1, 7, 10])).toBe(false); // head pin standing: not a split
    expect(isSplit([10])).toBe(false);
  });
});

describe('game stats', () => {
  it('counts strikes, spares and opens', () => {
    // X, 7/, 9-, X, X, X, 8/, 9/, X, X 8 1
    const g = bowl([10, 7, 3, 9, 0, 10, 10, 10, 8, 2, 9, 1, 10, 10, 8, 1]);
    const s = gameStats(g);
    expect(s.score).toBe(212);
    expect(s.strikes).toBe(6);
    expect(s.spares).toBe(3);
    expect(s.opens).toBe(1);
    expect(s.strikePct).toBe(55); // 6 strikes from 11 first balls
  });

  it('counts splits and conversions', () => {
    const g = newGame();
    addRoll(g, ALL_PINS, [7, 10]);
    addRoll(g, [7, 10], []);
    addRoll(g, ALL_PINS, [4, 6]);
    addRoll(g, [4, 6], [6]);
    const s = gameStats(g);
    expect(s.splits).toBe(2);
    expect(s.splitsConverted).toBe(1);
    expect(s.opens).toBe(1);
  });
});
