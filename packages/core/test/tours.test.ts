import { describe, expect, it } from 'vitest';
import { EVENTS, eventOutcome, getEvent, newCareer, type CareerState } from '../src/career';
import {
  advanceWeek,
  canEnterNow,
  eventRivals,
  eventSeed,
  eventsThisWeek,
  normaliseCareer,
  pointsTable,
  POINTS_BY_PLACE,
  qualifies,
  recordEventResult,
  SEASON_WEEKS,
  setAge,
  tourAccess,
} from '../src/tours';

const career = (patch: Partial<CareerState> = {}): CareerState => ({
  ...normaliseCareer(newCareer('tweener', 'right'), () => 42),
  ...patch,
});
const week = (s: CareerState, w: number): CareerState => ({ ...s, season: { ...s.season!, week: w, bowledThisWeek: false } });

describe('the calendar', () => {
  it('every event is in a week of the season (or weekly), with known patterns, ids unique', () => {
    expect(new Set(EVENTS.map((e) => e.id)).size).toBe(EVENTS.length);
    for (const e of EVENTS) {
      if (e.week === 'weekly') continue;
      expect(e.week).toBeGreaterThanOrEqual(1);
      expect(e.week).toBeLessThanOrEqual(SEASON_WEEKS);
    }
    // The events careers already reference are still there.
    for (const id of [
      'league-night',
      'moonlight-doubles',
      'city-open',
      'city-shootout',
      'state-champs',
      'regional-long',
      'national-masters',
      'pro-tour-final',
    ])
      expect(getEvent(id), id).toBeTruthy();
  });
  it('a new career starts in season 1, week 1, aged 30; league night is on every week', () => {
    const s = career();
    expect(s.season).toMatchObject({ number: 1, week: 1 });
    expect(s.age).toBe(30);
    expect(eventsThisWeek(s).map((e) => e.id)).toContain('league-night');
    expect(eventsThisWeek(week(s, 6)).map((e) => e.id)).toEqual(
      expect.arrayContaining(['league-night', 'national-masters', 'sen-lakeside']),
    );
  });
});

describe('tours', () => {
  it('regional from level 6, national from level 14 or with a card, senior from 50', () => {
    expect(tourAccess(career(), 'amateur')).toBeNull();
    expect(tourAccess(career(), 'regional')).toMatch(/level 6/);
    expect(tourAccess(career({ level: 6 }), 'regional')).toBeNull();
    expect(tourAccess(career({ level: 10 }), 'national')).toMatch(/level 14/);
    expect(tourAccess(career({ level: 10, nationalCard: true }), 'national')).toBeNull();
    expect(tourAccess(career({ age: 49 }), 'senior')).toMatch(/50/);
    expect(tourAccess(career({ age: 50 }), 'senior')).toBeNull();
  });

  it('one event a week, in its week, on a tour you can play', () => {
    const s = week(career({ level: 7, money: 5000 }), 2);
    expect(canEnterNow(s, getEvent('reg-midwest-lockport')!)).toBeNull();
    expect(canEnterNow(s, getEvent('reg-west-ventura')!)).toMatch(/week 4/);
    expect(canEnterNow(week(s, 6), getEvent('reg-midwest-lockport')!)).toMatch(/done/);
    expect(canEnterNow(week(s, 6), getEvent('national-masters')!)).toMatch(/level 14/);
    const played = { ...s, season: { ...s.season!, bowledThisWeek: true } };
    expect(canEnterNow(played, getEvent('league-night')!)).toMatch(/move on/);
  });

  it('the same rivals turn up week after week, and every event pays them points whether you bowl or not', () => {
    const s = week(career({ level: 7 }), 6);
    const a = eventRivals(s, getEvent('reg-midwest-lockport')!)!;
    const b = eventRivals(s, getEvent('reg-west-ventura')!)!;
    expect(a).toEqual(b);
    const table = pointsTable(s, 'regional');
    // Weeks 2, 4 and 5 have been held: three regional events.
    expect(Math.max(...table.map((r) => r.events))).toBe(3);
    expect(table.reduce((t, r) => t + r.titles, 0)).toBe(3);
    expect(table.find((r) => r.isPlayer)).toMatchObject({ points: 0, events: 0 });
    expect(pointsTable(s, 'regional')).toEqual(table); // deterministic
  });

  it('bowling an event records it: the player takes their place in the points', () => {
    let s = week(career({ level: 7, money: 5000 }), 2);
    const ev = getEvent('reg-midwest-lockport')!;
    const seed = eventSeed(s, ev);
    const games = [300, 300, 300];
    const out = eventOutcome(ev, seed, games, eventRivals(s, ev));
    expect(out.place).toBe(1);
    s = recordEventResult(s, ev, seed, games, out);
    expect(s.titles?.regional).toBe(1);
    expect(s.season!.bowledThisWeek).toBe(true);
    s = advanceWeek(s).state;
    expect(s.season).toMatchObject({ week: 3, bowledThisWeek: false });
    const me = pointsTable(s, 'regional').find((r) => r.isPlayer)!;
    expect(me).toMatchObject({ points: POINTS_BY_PLACE[0], titles: 1, events: 1 });
    // A regional title qualifies for the Players Invitational.
    expect(qualifies(s, getEvent('regional-invitational')!)).toBeNull();
    expect(qualifies(career({ level: 7 }), getEvent('regional-invitational')!)).toMatch(/title/);
  });

  it('the season ends after week 16: awards, a year older, a new season; a top-3 regional finish earns a national card', () => {
    let s = week(career({ level: 7, money: 9999 }), 1);
    for (let w = 1; w <= SEASON_WEEKS; w++) {
      const reg = eventsThisWeek(s).find((e) => e.tour === 'regional' && !e.invitational);
      if (reg) {
        const seed = eventSeed(s, reg);
        const games = Array(reg.games).fill(300);
        s = recordEventResult(s, reg, seed, games, eventOutcome(reg, seed, games, eventRivals(s, reg)));
      }
      const r = advanceWeek(s);
      s = r.state;
      if (w === SEASON_WEEKS) {
        expect(r.seasonEnd).not.toBeNull();
        expect(r.seasonEnd!.record.ranks.regional?.rank).toBe(1);
        expect(r.seasonEnd!.awards).toEqual(
          expect.arrayContaining([
            { tour: 'regional', kind: 'poy' },
            { tour: 'regional', kind: 'roy' },
          ]),
        );
      } else expect(r.seasonEnd).toBeNull();
    }
    expect(s.season).toMatchObject({ number: 2, week: 1, results: {} });
    expect(s.age).toBe(31);
    expect(s.nationalCard).toBe(true);
    expect(tourAccess(s, 'national')).toBeNull();
    expect(s.seasonHistory?.[0]).toMatchObject({ season: 1, age: 30 });
    expect(s.tourSeasons?.regional).toBe(1);
  });

  it('a career from before ages can set its age once', () => {
    const s = setAge(career(), 52);
    expect(tourAccess(s, 'senior')).toBeNull();
    expect(() => setAge(s, 40)).toThrow(/already/);
    expect(() => setAge(career(), 12)).toThrow(/16/);
  });
});
