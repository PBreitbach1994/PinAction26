import { beforeAll, describe, expect, it } from 'vitest';
import {
  bowlersOnPair,
  cloneOilGrid,
  createOilGrid,
  decodeOils,
  encodeOils,
  EVENTS,
  eventConditions,
  eventField,
  framesDone,
  getEvent,
  getOilPattern,
  initPhysics,
  LaneSim,
  liveStandings,
  Match,
  opponentGames,
  opponentScores,
  pairLane,
  rivalSheet,
  scoreThrough,
  seededRandom,
  sharedConditions,
  simulateGame,
  standings,
  stepladderFinal,
  totalScore,
  wearBefore,
  type LanePrep,
  type OilGrid,
  type PlayerGame,
  type ShotRecord,
} from '../src';

const pair = () => {
  const g = createOilGrid(getOilPattern('house-40'));
  return [g, cloneOilGrid(g)];
};
const total = (g: OilGrid) => g.units.reduce((s, r) => s + r.reduce((a, b) => a + b, 0), 0);
const player = { id: 'p', name: 'P', styleId: 'tweener', hand: 'right' as const, ballId: 'hybrid-benchmark', bumpers: false };
const strike: ShotRecord = { standing: [], placements: [], gutter: false, track: [] };
const bowlStrikes = (m: Match, n: number) => {
  for (let i = 0; i < n; i++) m.recordShotRecord(strike);
};

describe('lane traffic', () => {
  it('dries the pair game by game, the same way every time', () => {
    const left = [0, 1, 3, 5].map((gamesBefore) => {
      const oils = pair();
      wearBefore(oils, { seed: 3, bowlers: 5, gamesBefore });
      return total(oils[0]) + total(oils[1]);
    });
    for (let i = 1; i < left.length; i++) expect(left[i]).toBeLessThan(left[i - 1]);
    expect(left[3] / left[0]).toBeGreaterThan(0.4);
    const a = pair();
    const b = pair();
    wearBefore(a, { seed: 3, bowlers: 5, gamesBefore: 3 });
    wearBefore(b, { seed: 3, bowlers: 5, gamesBefore: 3 });
    expect(encodeOils(a)).toBe(encodeOils(b));
  });

  it('more bowlers on the pair wear it faster', () => {
    const [four, six] = [4, 6].map((bowlers) => {
      const oils = pair();
      wearBefore(oils, { seed: 3, bowlers, gamesBefore: 3 });
      return total(oils[0]) + total(oils[1]);
    });
    expect(six).toBeLessThan(four);
  });

  it('puts 4 to 6 bowlers on a pair (2 or 3 a lane), on an odd first lane that moves', () => {
    const counts = new Set<number>();
    for (let i = 0; i < 60; i++) {
      counts.add(bowlersOnPair(`k${i}`));
      const lanes = [0, 1, 2, 3].map((m) => pairLane(`k${i}`, m));
      expect(new Set(lanes).size).toBe(4);
      for (const l of lanes) expect(l % 2 === 1 && l >= 1 && l <= 23).toBe(true);
    }
    expect([...counts].sort()).toEqual([4, 5, 6]);
  });

  it('carries the exact oil over as text, and rejects oil for other lanes', () => {
    const oils = pair();
    wearBefore(oils, { seed: 9, bowlers: 4, gamesBefore: 2 });
    const copy = pair();
    decodeOils(encodeOils(oils), copy);
    expect(encodeOils(copy)).toBe(encodeOils(oils));
    expect(() => decodeOils(encodeOils(oils), [pair()[0]])).toThrow();
  });
});

describe('a match on a shared pair', () => {
  const prep: LanePrep = { traffic: { seed: 11, bowlers: 5, gamesBefore: 2 } };

  it('starts on worn oil, not fresh', () => {
    const fresh = new Match([player], 'house-40', { pair: true });
    const worn = new Match([player], 'house-40', { pair: true, prep });
    expect(total(worn.oils[0])).toBeLessThan(total(fresh.oils[0]) * 0.95);
  });

  it('the others bowl each frame once you have, on both lanes', () => {
    const m = new Match([player], 'house-40', { pair: true, prep });
    const before = m.oils.map(total);
    bowlStrikes(m, 1); // no track of its own, so any wear is theirs
    m.oils.forEach((o, i) => expect(total(o)).toBeLessThan(before[i]));
  });

  it('comes out the same whether oil is read every ball or only at the end, and after a restore', () => {
    const a = new Match([player], 'house-40', { pair: true, prep });
    const b = new Match([player], 'house-40', { pair: true, prep });
    for (let i = 0; i < 7; i++) {
      bowlStrikes(a, 1);
      void a.oils;
      bowlStrikes(b, 1);
    }
    const c = Match.restore([player], 'house-40', Array<ShotRecord>(7).fill(strike), { pair: true, prep });
    expect(encodeOils(b.oils)).toBe(encodeOils(a.oils));
    expect(encodeOils(c.oils)).toBe(encodeOils(a.oils));
  });

  it('carried oil replaces the wear from earlier games', () => {
    const first = new Match([player], 'house-40', { pair: true, prep });
    bowlStrikes(first, 12);
    const oil = encodeOils(first.oils);
    const next = new Match([player], 'house-40', { pair: true, prep: { oil, traffic: { ...prep.traffic!, gamesBefore: 3 } } });
    expect(encodeOils(next.oils)).toBe(oil);
  });
});

describe('the physics feels it', () => {
  let R: Awaited<ReturnType<typeof initPhysics>>;
  beforeAll(async () => {
    R = await initPhysics();
  });
  it('the same shot hooks more on a pair with games on it', () => {
    const at = (gamesBefore: number) => {
      const oils = pair();
      wearBefore(oils, { seed: 7, bowlers: 5, gamesBefore });
      const sim = new LaneSim(R, oils[0]);
      sim.setPins([]);
      const a = sim.simulateToPins({
        hand: 'right',
        ballId: 'hybrid-benchmark',
        laydownBoard: 14,
        targetBoard: 9,
        speedMph: 17.5,
        revRpm: 360,
        axisRotationDeg: 45,
        axisTiltDeg: 14,
        launchErrorDeg: 0,
      });
      sim.dispose();
      return a.boardAtPins;
    };
    const [fresh, worn] = [at(0), at(3)];
    expect(worn - fresh).toBeGreaterThan(0.5);
    expect(worn - fresh).toBeLessThan(6);
  });
});

describe('event lanes', () => {
  const league = EVENTS.find((e) => e.week === 'weekly')!;
  const major = EVENTS.find((e) => e.stepladder)!;
  const tournament = EVENTS.find((e) => e.week !== 'weekly' && e.games > 1)!;

  it('league night stays on its pair; a tournament moves each game, never onto fresh oil', () => {
    const l0 = eventConditions(league, 5, []);
    const l1 = eventConditions(league, 5, [180]);
    expect(l1.lane).toBe(l0.lane);
    expect([l0.staysOnPair, l1.staysOnPair]).toEqual([false, true]);
    const t0 = eventConditions(tournament, 5, []);
    const t1 = eventConditions(tournament, 5, [180]);
    expect(t1.lane).not.toBe(t0.lane);
    expect(t1.staysOnPair).toBe(false);
    expect(t1.traffic.gamesBefore).toBe(1);
  });

  it('the TV final is one pair with only the two finalists on it', () => {
    const c = eventConditions(major, 5, Array<number>(major.games).fill(300));
    expect(c.traffic.bowlers).toBe(2);
    expect(c.staysOnPair).toBe(false);
  });

  it('everyone sharing an online key gets the same lanes', () => {
    expect(sharedConditions('t:1:2')).toEqual(sharedConditions('t:1:2'));
    expect(sharedConditions('d:1', { headToHead: true }).traffic.bowlers).toBe(2);
  });
});

describe('live standings', () => {
  const partial = (g: PlayerGame, frames: number): PlayerGame => ({ frames: g.frames.slice(0, frames) });

  it('scoreThrough counts pins so far and ends on the real score', () => {
    const r = seededRandom(4);
    for (let i = 0; i < 200; i++) {
      const g = simulateGame(150 + (i % 90), r);
      expect(scoreThrough(g)).toBe(totalScore(g));
      for (let f = 1; f <= 10; f++) expect(scoreThrough(g, f)).toBeGreaterThanOrEqual(scoreThrough(g, f - 1));
    }
  });

  it('finishes on exactly the official standings', () => {
    for (const ev of EVENTS.filter((e) => e.games > 1).slice(0, 6)) {
      const mine = Array.from({ length: ev.games }, (_, i) => simulateGame(200, seededRandom(i + 1)));
      const scores = mine.map(totalScore);
      const n = ev.games - 1;
      const live = liveStandings(eventField({ eventId: ev.id, seed: 8, bowled: scores.slice(0, n) })!, 'Me', mine[n]);
      const official = standings(ev, 8, 'Me', scores);
      expect(live.map((r) => r.total)).toEqual(official.map((r) => r.total));
      expect(live.findIndex((r) => r.isMe)).toBe(official.findIndex((r) => r.isPlayer));
    }
  });

  it('never shows a rival past the frame I have finished', () => {
    const ev = EVENTS[0];
    const field = eventField({ eventId: ev.id, seed: 8, bowled: [] })!;
    const me = partial(simulateGame(190, seededRandom(2)), 4);
    for (const r of liveStandings(field, 'Me', me)) expect(r.thru).toBeLessThanOrEqual(framesDone(me));
    expect(rivalSheet(field.rivals[0], me).frames.length).toBe(framesDone(me));
    expect(field.rivals.map((r) => totalScore(r.game))).toEqual(opponentScores(ev, 8).map((o) => o.games[0]));
    expect(opponentGames(ev, 8).length).toBe(ev.field);
  });

  it("the final shows the opponent's game that decides the match", () => {
    const ev = getEvent(EVENTS.find((e) => e.stepladder)!.id)!;
    // Find a seed and scores that put me in the ladder with a match to bowl.
    const q = Array<number>(ev.games).fill(258);
    const seed = Array.from({ length: 200 }, (_, i) => i).find((s) => stepladderFinal(ev, s, q, [])?.playerToBowl)!;
    expect(seed).toBeDefined();
    const field = eventField({ eventId: ev.id, seed, bowled: q })!;
    expect(field.kind).toBe('match');
    const theirs = totalScore(field.rivals[0].game);
    for (const mine of [theirs - 1, theirs, theirs + 1]) {
      const after = stepladderFinal(ev, seed, q, [mine])!;
      const decided = after.matches.find((m) => m.a?.isPlayer || m.b?.isPlayer)!;
      const iWon = (decided.winner === 'a' ? decided.a : decided.b)?.isPlayer ?? false;
      expect(iWon).toBe(mine > theirs || (mine === theirs && field.tieToMe));
    }
  });
});
