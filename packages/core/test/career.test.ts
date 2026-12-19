import { describe, expect, it } from 'vitest';
import {
  addXp,
  ATTRIBUTE_MAX,
  canEnter,
  careerBowler,
  EVENTS,
  eventOutcome,
  gamesStillToBowl,
  stepladderFinal,
  applyEventOutcome,
  getEvent,
  makeOpponents,
  newCareer,
  opponentScores,
  POINTS_PER_LEVEL,
  seededRandom,
  simulateGame,
  spendPoints,
  standings,
  totalScore,
  xpForGame,
  xpForLevel,
  isGameComplete,
  getStyle,
} from '../src/index';

describe('levelling', () => {
  it('needs more XP for each level and awards points', () => {
    expect(xpForLevel(2)).toBeGreaterThan(xpForLevel(1));
    const { state, levelsGained } = addXp(newCareer('tweener', 'right'), xpForLevel(1) + xpForLevel(2) + 5);
    expect(levelsGained).toBe(2);
    expect(state.level).toBe(3);
    expect(state.xp).toBe(5);
    expect(state.unspentPoints).toBe(2 * POINTS_PER_LEVEL);
  });

  it('a better game earns more XP, and every game earns some', () => {
    expect(xpForGame({ score: 220, strikes: 7, spares: 2, splitsConverted: 0 })).toBeGreaterThan(
      xpForGame({ score: 120, strikes: 1, spares: 3, splitsConverted: 0 }),
    );
    expect(xpForGame({ score: 0, strikes: 0, spares: 0, splitsConverted: 0 })).toBeGreaterThan(0);
  });

  it('spends points only as allowed', () => {
    const c = { ...newCareer('tweener', 'right'), unspentPoints: 3 };
    const s = spendPoints(c, { revs: 2, accuracy: 1 });
    expect(s.attributes.revs).toBe(c.attributes.revs + 2);
    expect(s.unspentPoints).toBe(0);
    expect(() => spendPoints(c, { revs: 4 })).toThrow(/Not enough/);
    expect(() => spendPoints(c, { revs: -1 })).toThrow(/Invalid/);
    expect(() => spendPoints({ ...c, attributes: { ...c.attributes, revs: ATTRIBUTE_MAX } }, { revs: 1 })).toThrow(/above/);
  });

  it('attributes make the bowler better in the right ways', () => {
    const rookie = careerBowler(newCareer('tweener', 'right'));
    const pro = careerBowler({ styleId: 'tweener', attributes: { accuracy: 90, power: 90, revs: 90, control: 90 } });
    expect(pro.revRate).toBeGreaterThan(rookie.revRate);
    expect(pro.speedRange[1]).toBeGreaterThan(rookie.speedRange[1]);
    expect(pro.accuracy).toBeGreaterThan(rookie.accuracy);
    expect(pro.meterFallTime).toBeGreaterThan(rookie.meterFallTime);
    // A 50 in everything is the style as designed.
    const mid = careerBowler({ styleId: 'tweener', attributes: { accuracy: 50, power: 50, revs: 50, control: 50 } });
    expect(mid.revRate).toBe(getStyle('tweener').revRate);
  });
});

describe('opponents', () => {
  it("simulated games average close to the opponent's average", () => {
    for (const avg of [120, 160, 200, 230]) {
      const r = seededRandom(avg);
      let sum = 0;
      for (let i = 0; i < 1500; i++) {
        const g = simulateGame(avg, r);
        expect(isGameComplete(g)).toBe(true);
        sum += totalScore(g);
      }
      expect(Math.abs(sum / 1500 - avg), `average ${avg}`).toBeLessThan(6);
    }
  });

  it('are deterministic from the seed, with unique names', () => {
    expect(makeOpponents(42, 10, [150, 200])).toEqual(makeOpponents(42, 10, [150, 200]));
    expect(new Set(makeOpponents(42, 30, [150, 200]).map((o) => o.name)).size).toBe(30);
    const ev = getEvent('city-open')!;
    expect(opponentScores(ev, 7)).toEqual(opponentScores(ev, 7));
  });
});

describe('events', () => {
  const ev = getEvent('league-night')!;

  it('have unique ids, rising tiers and a prize table', () => {
    expect(new Set(EVENTS.map((e) => e.id)).size).toBe(EVENTS.length);
    for (const e of EVENTS) {
      expect(e.prizes.length).toBeGreaterThan(0);
      expect(e.prizes).toEqual([...e.prizes].sort((a, b) => b - a));
      expect(e.prizes.length).toBeLessThan(e.field + 1);
    }
  });

  it('check level and money', () => {
    const c = newCareer('tweener', 'right');
    expect(canEnter(c, ev)).toBeNull();
    expect(canEnter(c, getEvent('pro-tour-final')!)).toMatch(/level/);
    expect(canEnter({ ...c, level: 99, money: 0 }, getEvent('city-open')!)).toMatch(/Entry/);
  });

  it('rank the player against the field and pay out', () => {
    const perfect = eventOutcome(ev, 1, [300, 300, 300]);
    expect(perfect.place).toBe(1);
    expect(perfect.prize).toBe(ev.prizes[0]);
    const awful = eventOutcome(ev, 1, [10, 10, 10]);
    expect(awful.place).toBe(ev.field + 1);
    expect(awful.prize).toBe(0);
    expect(() => eventOutcome(ev, 1, [200])).toThrow(/games/);
    const after = applyEventOutcome(newCareer('tweener', 'right'), ev, perfect);
    expect(after.money).toBe(150 + ev.prizes[0]);
    expect(after.eventsWon).toBe(1);
  });

  it('show standings part-way through, with opponents through the same games', () => {
    const table = standings(ev, 3, 'Me', [200]);
    expect(table).toHaveLength(ev.field + 1);
    expect(table.every((r) => r.games.length === 1)).toBe(true);
    expect(table.map((r) => r.total)).toEqual([...table.map((r) => r.total)].sort((a, b) => b - a));
  });
});

describe('majors: a stepladder final for the top five', () => {
  const ev = getEvent('state-champs')!;
  const huge = Array(ev.games).fill(300);
  const poor = Array(ev.games).fill(90);
  it('the top qualifier waits for the title match; the ladder below is bowled by the opponents', () => {
    const ladder = stepladderFinal(ev, 42, huge, [])!;
    expect(ladder.matches.map((m) => m.name)).toEqual(['Match 1', 'Match 2', 'Match 3', 'Title match']);
    // Matches 1-3 are between opponents and already decided; the player meets the climber in the title match.
    expect(ladder.matches.slice(0, 3).every((m) => m.winner)).toBe(true);
    expect(ladder.matches[3]).toMatchObject({ b: { isPlayer: true, seed: 1 }, winner: null });
    expect(ladder).toMatchObject({ playerToBowl: true, done: false, playerPlace: null });
    expect(ladder.nextOpponent).toBe(ladder.matches[3].a!.name);
    // Deterministic.
    expect(stepladderFinal(ev, 42, huge, [])).toEqual(ladder);
  });

  it('winning the title match makes the player champion (1st and the top prize); losing it is 2nd', () => {
    const won = stepladderFinal(ev, 42, huge, [300])!;
    expect(won).toMatchObject({ done: true, playerPlace: 1, champion: 'You', playerToBowl: false });
    expect(eventOutcome(ev, 42, [...huge, 300])).toMatchObject({ place: 1, prize: ev.prizes[0] });
    const lost = stepladderFinal(ev, 42, huge, [0])!;
    expect(lost.playerPlace).toBe(2);
    expect(eventOutcome(ev, 42, [...huge, 0])).toMatchObject({ place: 2, prize: ev.prizes[1] });
  });

  it('the 5th qualifier climbs one match at a time, and is out (5th) if they lose match 1', () => {
    // Find a seed where these qualifying scores land the player 5th.
    let seed = 1;
    let ladder = null;
    const mid = Array(ev.games).fill(222);
    for (; seed < 500; seed++) {
      ladder = stepladderFinal(ev, seed, mid, []);
      if (ladder?.matches[0].a?.isPlayer) break;
    }
    expect(ladder!.matches[0].a).toMatchObject({ isPlayer: true, seed: 5 });
    expect(ladder!.playerToBowl).toBe(true);
    expect(stepladderFinal(ev, seed, mid, [0])!.playerPlace).toBe(5);
    expect(() => eventOutcome(ev, seed, mid)).toThrow(/still to bowl/);
    expect(gamesStillToBowl(ev, seed, mid)).toBe(1);
    // A win moves them up to match 2, against the 3rd qualifier.
    const climbing = stepladderFinal(ev, seed, mid, [300])!;
    expect(climbing.matches[0].winner).toBe('a');
    expect(climbing.matches[1]).toMatchObject({ a: { isPlayer: true }, b: { seed: 3 }, winner: null });
    expect(climbing.playerToBowl).toBe(true);
    // Four wins: champion from 5th.
    expect(eventOutcome(ev, seed, [...mid, 300, 300, 300, 300]).place).toBe(1);
  });

  it('outside the top five there is no ladder: the qualifying place stands', () => {
    expect(stepladderFinal(ev, 42, poor, [])).toBeNull();
    expect(gamesStillToBowl(ev, 42, poor)).toBe(0);
    expect(eventOutcome(ev, 42, poor).place).toBeGreaterThan(5);
    // Smaller events have no ladder at all.
    expect(stepladderFinal(getEvent('league-night')!, 42, Array(3).fill(300), [])).toBeNull();
  });
});
