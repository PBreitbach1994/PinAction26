import { describe, expect, it } from 'vitest';
import { getEvent, newCareer, tierMinLevels, type CareerState } from '../src/career';
import {
  applyContractEvent,
  contractOffers,
  keptBallRule,
  MAX_STRIKES,
  releaseContract,
  shopPrice,
  signContract,
  SPONSORS,
} from '../src/contracts';
import { BALLS, getBall } from '../src/balls';

const LV = tierMinLevels();
const ev = getEvent('league-night')!;
const career = (patch: Partial<CareerState> = {}): CareerState => ({ ...newCareer('tweener', 'right'), ...patch });
const STORM = 'storm-alpha-crux';
const PLASTIC = 'brunswick-tzone';
const OTHER = BALLS.find((b) => b.brand === 'Hammer')!.id;

describe('sponsorship contracts', () => {
  it('every sponsor makes balls in the catalogue', () => {
    for (const s of SPONSORS)
      expect(
        BALLS.some((b) => b.brand === s.brand),
        s.brand,
      ).toBe(true);
    expect(getBall(PLASTIC).coverstock).toBe('plastic');
  });

  it('no offers until the bowler is noticed; then two or three, sized to the tier, changing after each event', () => {
    expect(contractOffers(career(), LV)).toEqual([]);
    const local = contractOffers(career({ level: 3 }), LV);
    expect(local.length).toBeGreaterThanOrEqual(2);
    expect(local.length).toBeLessThanOrEqual(3);
    expect(new Set(local.map((o) => o.sponsorId)).size).toBe(local.length);
    const pro = contractOffers(career({ level: 25 }), LV);
    expect(Math.min(...pro.map((o) => o.perEvent))).toBeGreaterThan(Math.max(...local.map((o) => o.perEvent)));
    expect(contractOffers(career({ level: 3 }), LV)).toEqual(local); // deterministic
    expect(contractOffers(career({ level: 3, eventsPlayed: 1 }), LV)).not.toEqual(local);
  });

  it('signing pays the bonus; only offers on the table can be signed, and one contract at a time', () => {
    const s0 = career({ level: 3 });
    const offer = contractOffers(s0, LV)[0];
    const s1 = signContract(s0, offer.id, LV);
    expect(s1.money).toBe(s0.money + offer.signingBonus);
    expect(s1.contract).toMatchObject({ sponsorId: offer.sponsorId, eventsDone: 0, strikes: 0 });
    expect(() => signContract(s1, offer.id, LV)).toThrow(/already/);
    expect(() => signContract(s0, 'storm:99:0', LV)).toThrow(/no longer/);
    expect(contractOffers(s1, LV)).toEqual([]);
  });

  it("the ball rule: the sponsor's brand for 90% of reactive throws; spare balls don't count", () => {
    const c = { sponsorId: 'storm' };
    expect(keptBallRule(c, [...Array(10).fill(STORM), ...Array(8).fill(PLASTIC)])).toBe(true);
    expect(keptBallRule(c, [...Array(9).fill(STORM), OTHER])).toBe(true);
    expect(keptBallRule(c, [...Array(8).fill(STORM), OTHER, OTHER])).toBe(false);
    expect(keptBallRule(c, [PLASTIC, PLASTIC])).toBe(false);
  });

  it('pays per event and bonuses; misses pay nothing and count a strike; two strikes end it', () => {
    const s0 = career({ level: 3 });
    const storm = contractOffers(s0, LV).find((o) => o.sponsorId === 'storm') ?? contractOffers(s0, LV)[0];
    const brandBall = BALLS.find(
      (b) => b.brand === SPONSORS.find((s) => s.id === storm.sponsorId)!.brand && b.coverstock !== 'plastic',
    )!.id;
    let s = signContract(s0, storm.id, LV);
    const won = applyContractEvent(s, ev, { place: 1 }, Array(30).fill(brandBall), [200, 210, 190]);
    expect(won.payout).toMatchObject({ kept: true, fee: storm.perEvent, bonus: storm.winBonus });
    expect(won.state.money).toBe(s.money + storm.perEvent + storm.winBonus);
    s = won.state;
    for (let i = 0; i < MAX_STRIKES; i++) {
      const r = applyContractEvent(s, ev, { place: 1 }, Array(30).fill(OTHER), [200]);
      expect(r.payout).toMatchObject({ kept: false, fee: 0, bonus: 0 });
      s = r.state;
    }
    expect(s.contract).toBeNull();
    expect(s.contractHistory?.[0]).toMatchObject({ sponsorId: storm.sponsorId, outcome: 'ended (ball rule)' });
  });

  it('finishing with the goal average earns a renewal on better terms', () => {
    const s0 = career({ level: 3 });
    const offer = contractOffers(s0, LV)[0];
    const brandBall = BALLS.find(
      (b) => b.brand === SPONSORS.find((s) => s.id === offer.sponsorId)!.brand && b.coverstock !== 'plastic',
    )!.id;
    let s = signContract(s0, offer.id, LV);
    for (let i = 0; i < offer.events; i++) {
      s = applyContractEvent(s, ev, { place: 8 }, Array(30).fill(brandBall), [250, 250, 250]).state;
      s = { ...s, eventsPlayed: s.eventsPlayed + 1 };
    }
    expect(s.contract).toBeNull();
    expect(s.contractHistory?.[0].outcome).toBe('goal met');
    const renewal = contractOffers(s, LV).find((o) => o.renewal)!;
    expect(renewal.sponsorId).toBe(offer.sponsorId);
    expect(renewal.discountPct).toBeGreaterThan(offer.discountPct);
  });

  it("the sponsor's balls are cheaper in the pro shop; releasing ends the deal", () => {
    const s0 = career({ level: 3 });
    const offer = contractOffers(s0, LV)[0];
    const s = signContract(s0, offer.id, LV);
    const brand = SPONSORS.find((x) => x.id === offer.sponsorId)!.brand;
    const theirs = BALLS.find((b) => b.brand === brand && (b.price ?? 0) > 0)!;
    const notTheirs = BALLS.find((b) => b.brand !== brand && b.brand !== 'PinAction' && (b.price ?? 0) > 0)!;
    expect(shopPrice(s, theirs.id)).toBe(Math.round(theirs.price! * (1 - offer.discountPct / 100)));
    expect(shopPrice(s, notTheirs.id)).toBe(notTheirs.price);
    const released = releaseContract(s);
    expect(released.contract).toBeNull();
    expect(released.contractHistory?.[0].outcome).toBe('released');
    expect(shopPrice(released, theirs.id)).toBe(theirs.price);
  });
});
