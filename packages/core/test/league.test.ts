import { describe, expect, it } from 'vitest';
import {
  average,
  stepladder,
  teamEntry,
  stepladderRoundName,
  bracketOrder,
  bracketSize,
  firstRound,
  handicap,
  matchPoints,
  matchWinner,
  roundCount,
  roundName,
  roundRobin,
} from '../src/league';

describe('handicap and average', () => {
  it('is floor((base - average) x percent), never negative', () => {
    expect(handicap(160, 220, 90)).toBe(54);
    expect(handicap(230, 220, 90)).toBe(0);
    expect(handicap(null, 220, 90)).toBe(0);
    expect(handicap(199, 220, 100)).toBe(21);
  });

  it('averages are truncated', () => {
    expect(average([200, 201])).toBe(200);
    expect(average([])).toBeNull();
  });
});

describe('round robin', () => {
  it('everyone meets everyone once over n-1 weeks', () => {
    const players = ['a', 'b', 'c', 'd', 'e', 'f'];
    const met = new Set<string>();
    for (let w = 1; w <= 5; w++) {
      const pairs = roundRobin(players, w);
      expect(pairs).toHaveLength(3);
      const seen = pairs.flat();
      expect(new Set(seen).size).toBe(6); // each bowler once a week
      for (const [x, y] of pairs) met.add([x, y].sort().join('-'));
    }
    expect(met.size).toBe(15); // all 15 pairings
    // Week 6 starts the cycle again.
    expect(roundRobin(players, 6)).toEqual(roundRobin(players, 1));
  });

  it('with an odd number, one bowler a week has no opponent, a different one each week', () => {
    const byes = new Set<string>();
    for (let w = 1; w <= 5; w++) {
      const pairs = roundRobin(['a', 'b', 'c', 'd', 'e'], w);
      const bye = pairs.filter(([, y]) => y === null);
      expect(bye).toHaveLength(1);
      byes.add(bye[0][0]);
    }
    expect(byes.size).toBe(5);
  });
});

describe('weekly points', () => {
  it('a point per game won with handicap, and one for the series', () => {
    // A: 200 x3 scratch, 0 handicap. B: 150, 180, 170 with 40 handicap = 190, 220, 210.
    const [a, b] = matchPoints(
      { games: [200, 200, 200], handicap: 0, average: 200 },
      { games: [150, 180, 170], handicap: 40, average: 160 },
      3,
    );
    expect([a, b]).toEqual([1, 3]); // B wins games 2 and 3 and the series (620 vs 600)
  });

  it('splits ties, and a missing game loses', () => {
    expect(matchPoints({ games: [200], handicap: 0, average: 200 }, { games: [200], handicap: 0, average: 200 }, 1)).toEqual([1, 1]);
    expect(matchPoints({ games: [150, 150], handicap: 0, average: 150 }, { games: [140], handicap: 0, average: 140 }, 2)).toEqual([3, 0]);
  });

  it('without an opponent, you bowl against your own average', () => {
    // Average 180, no handicap: beat it twice of three, and the series.
    expect(matchPoints({ games: [190, 170, 200], handicap: 0, average: 180 }, null, 3)).toEqual([3, 0]);
  });
});

describe('brackets', () => {
  it('sizes to the next power of two and seeds the top players apart', () => {
    expect(bracketSize(5)).toBe(8);
    expect(bracketSize(8)).toBe(8);
    expect(bracketOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    expect(roundCount(5)).toBe(3);
    expect(roundName(3, 3)).toBe('Final');
    expect(roundName(2, 3)).toBe('Semifinals');
  });

  it('gives byes to the top seeds', () => {
    const pairs = firstRound(['s1', 's2', 's3', 's4', 's5']);
    expect(pairs).toEqual([
      ['s1', null],
      ['s4', 's5'],
      ['s2', null],
      ['s3', null],
    ]);
  });

  it('the higher score wins; a tie goes to the higher seed', () => {
    expect(matchWinner({ score: 200, seed: 4 }, { score: 190, seed: 1 })).toBe('a');
    expect(matchWinner({ score: 200, seed: 4 }, { score: 200, seed: 1 })).toBe('b');
  });
});

describe('stepladder finals', () => {
  it('five qualifiers: 5 v 4, then the winner meets 3, 2 and finally 1', () => {
    const ladder = stepladder(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
    expect(ladder).toEqual([
      { round: 1, player1: 'E', player2: 'D' },
      { round: 2, player1: null, player2: 'C' },
      { round: 3, player1: null, player2: 'B' },
      { round: 4, player1: null, player2: 'A' },
    ]);
    expect(ladder.map((m) => stepladderRoundName(m.round, ladder.length))).toEqual(['Match 1', 'Match 2', 'Match 3', 'Title match']);
  });
  it('fewer qualifiers make a shorter ladder; one is no ladder', () => {
    expect(stepladder(['A', 'B', 'C'])).toEqual([
      { round: 1, player1: 'C', player2: 'B' },
      { round: 2, player1: null, player2: 'A' },
    ]);
    expect(stepladder(['A', 'B'])).toEqual([{ round: 1, player1: 'B', player2: 'A' }]);
    expect(stepladder(['A'])).toEqual([]);
  });
});

describe('team leagues', () => {
  const amy = { games: [200, 180], handicap: 10, average: 190 };
  const bob = { games: [150], handicap: 40, average: 160 };
  it('a team game is the sum of its bowlers; the team handicap is the sum of theirs', () => {
    expect(teamEntry([amy, { ...bob, games: [150, 170] }], 2, false)).toEqual({ games: [350, 350], handicap: 50, average: 350 });
  });
  it('during the week, a game counts once everyone has bowled it', () => {
    expect(teamEntry([amy, bob], 2, false).games).toEqual([350]);
  });
  it('after the week, a missing bowler is a blind: their average less ten', () => {
    expect(teamEntry([amy, bob], 2, true).games).toEqual([350, 180 + 150]);
    expect(teamEntry([amy, { games: [], handicap: 0, average: null }], 1, true).games).toEqual([200]);
  });
  it('teams score points like bowlers do', () => {
    const a = teamEntry([amy, { ...bob, games: [150, 170] }], 2, true);
    const b = teamEntry(
      [
        { games: [190, 190], handicap: 0, average: 190 },
        { games: [190, 190], handicap: 0, average: 190 },
      ],
      2,
      true,
    );
    // 350+50 v 380 twice: team a wins both games and the series.
    expect(matchPoints(a, b, 2)).toEqual([3, 0]);
  });
});
