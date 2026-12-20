import { describe, expect, it } from 'vitest';
import { getEvent, newCareer, type CareerState } from '../src/career';
import {
  applyContractEvent,
  arsenalRule,
  ballAllowed,
  COMPANIES,
  makesPlastic,
  contractMidSeason,
  contractOffers,
  contractSeasonEnd,
  eligibleLevel,
  eventIncentives,
  normaliseContract,
  payFor,
  releaseContract,
  shopPrice,
  signContract,
  SPONSORS,
  STEPLADDER_INCENTIVES,
} from '../src/contracts';
import { BALLS, getBall } from '../src/balls';
import { normaliseCareer } from '../src/tours';

const career = (patch: Partial<CareerState> = {}): CareerState => ({
  ...normaliseCareer(newCareer('tweener', 'right'), () => 7),
  ...patch,
});
const ball = (brand: string, plastic = false) => BALLS.find((b) => b.brand === brand && (b.coverstock === 'plastic') === plastic)!.id;

describe('companies and sponsors', () => {
  it('every brand in the catalogue belongs to a company, and every sponsor makes balls', () => {
    for (const b of BALLS.filter((x) => x.brand !== 'PinAction'))
      expect(
        COMPANIES.some((c) => c.brands.includes(b.brand)),
        b.brand,
      ).toBe(true);
    for (const s of SPONSORS)
      expect(
        BALLS.some((b) => b.brand === s.brand),
        s.brand,
      ).toBe(true);
  });
});

describe('staff levels', () => {
  it('nothing until noticed; then advisory, regional, national and pro as the career grows', () => {
    expect(eligibleLevel(career())).toBeNull();
    expect(eligibleLevel(career({ level: 3 }))).toBe('advisory');
    expect(eligibleLevel(career({ level: 10 }))).toBe('regional');
    expect(eligibleLevel(career({ level: 18 }))).toBe('national');
    expect(eligibleLevel(career({ level: 15, titles: { national: 2 } }))).toBe('pro');
  });

  it('each company offers the level earned, with one of its brands as primary; deterministic, new after each event', () => {
    const s = career({ level: 10 });
    const offers = contractOffers(s);
    expect(offers.map((o) => o.companyId)).toEqual(COMPANIES.map((c) => c.id));
    for (const o of offers) {
      expect(o.level).toBe('regional');
      expect(SPONSORS.find((x) => x.id === o.sponsorId)!.companyId).toBe(o.companyId);
    }
    expect(contractOffers(s)).toEqual(offers);
    expect(contractOffers({ ...s, eventsPlayed: s.eventsPlayed + 1 })).not.toEqual(offers);
  });
});

describe('a contract', () => {
  const signed = () => {
    const s = career({ level: 10 });
    const offer = contractOffers(s).find((o) => o.companyId === 'spi')!;
    return { offer, s: signContract(s, offer.id) };
  };

  it('signing pays the first half of the staff budget as credit; one at a time; only offers on the table', () => {
    const { offer, s } = signed();
    expect(s.staffCredit).toBe(Math.round(offer.budget / 2));
    expect(s.contract).toMatchObject({ companyId: 'spi', seasonsLeft: offer.seasons, earned: Math.round(offer.budget / 2) });
    expect(() => signContract(s, offer.id)).toThrow(/already/);
    expect(() => signContract(career({ level: 10 }), 'spi:storm:regional:9:9')).toThrow(/no longer/);
  });

  it("is exclusive to the company's family of brands, spare ball included", () => {
    const { s } = signed();
    expect(ballAllowed(s.contract, ball('Storm'))).toBe(true);
    expect(ballAllowed(s.contract, ball('Roto Grip'))).toBe(true); // same company
    expect(ballAllowed(s.contract, ball('Hammer'))).toBe(false);
    expect(ballAllowed(s.contract, ball('Storm', true))).toBe(true);
    expect(ballAllowed(s.contract, ball('Brunswick', true))).toBe(false); // SPI makes its own spare balls
    expect(ballAllowed(null, ball('Hammer'))).toBe(true);
    // Motiv makes its own spare ball (the Aspire), so other brands' spare balls are out.
    expect(ballAllowed({ companyId: 'motiv' }, ball('Brunswick', true))).toBe(false);
    expect(ballAllowed({ companyId: 'motiv' }, ball('Motiv', true))).toBe(true);
    expect(ballAllowed({ companyId: 'motiv' }, ball('Storm'))).toBe(false);
    // Every company makes a spare ball today; if one didn't, any spare ball would be allowed.
    for (const c of COMPANIES) expect(makesPlastic(c), c.id).toBe(true);
  });

  it('at least half of the company balls in the bag must be the primary brand', () => {
    const { s } = signed();
    const primary = SPONSORS.find((x) => x.id === s.contract!.sponsorId)!.brand;
    const other = ['Storm', 'Roto Grip', '900 Global'].find((b) => b !== primary)!;
    expect(arsenalRule(s.contract, [ball(primary), ball(other)])).toBeNull();
    expect(arsenalRule(s.contract, [ball(primary), ball(other), ball(other)])).toMatch(/at least half/);
    expect(arsenalRule(s.contract, [ball('Hammer')])).toMatch(/carry at least one/);
  });

  it('pays stepladder incentives by place and broadcast (majors more), titles and a televised 300', () => {
    const masters = getEvent('national-masters')!;
    const inc = eventIncentives(masters, { place: 1 }, [300], 1);
    expect(inc.map((i) => i.amount)).toEqual([STEPLADDER_INCENTIVES.network.major[0], 5000]);
    expect(eventIncentives(getEvent('nat-ws-shark')!, { place: 3 }, [210], 1)[0].amount).toBe(STEPLADDER_INCENTIVES.livestream.standard[2]);
    // Didn't make the final (no ladder games): nothing.
    expect(eventIncentives(masters, { place: 9 }, [], 1)).toEqual([]);
    expect(eventIncentives(getEvent('reg-west-ventura')!, { place: 1 }, [], 1)[0].amount).toBe(500);
    const { s } = signed();
    const r = applyContractEvent(s, masters, { place: 2 }, [220, 230], [240]);
    expect(r.state.money).toBe(s.money + STEPLADDER_INCENTIVES.network.major[1]);
    expect(r.state.contract!.games).toEqual([220, 230, 240]);
  });

  it('second budget half mid-season; at season end awards and retainer, credit lost, renewal when the target is met', () => {
    const { offer, s } = signed();
    const mid = contractMidSeason({ ...s, season: { ...s.season!, week: 9 } });
    expect(mid.staffCredit).toBe(Math.round(offer.budget / 2) * 2);
    expect(contractMidSeason(mid).staffCredit).toBe(mid.staffCredit); // once
    let st: CareerState = { ...mid, contract: { ...mid.contract!, seasonsLeft: 1, games: [250, 250] } };
    st = contractSeasonEnd(st, [{ tour: 'regional', kind: 'poy' }], 1);
    expect(st.money).toBe(mid.money + 1000);
    expect(st.contract).toBeNull();
    expect(st.staffCredit).toBe(0);
    expect(st.contractHistory?.[0]).toMatchObject({ sponsorId: offer.sponsorId, outcome: 'goal met' });
    const renewal = contractOffers(st).find((o) => o.renewal)!;
    expect(renewal.sponsorId).toBe(offer.sponsorId);
    expect(renewal.discountPct).toBeGreaterThan(offer.discountPct);
  });

  it('staff price and staff credit on company balls only; releasing ends it', () => {
    const { offer, s } = signed();
    const theirs = BALLS.find((b) => b.brand === 'Storm' && (b.price ?? 0) > 100)!;
    const notTheirs = BALLS.find((b) => b.brand === 'Hammer' && (b.price ?? 0) > 0)!;
    expect(shopPrice(s, theirs.id)).toBe(Math.round(theirs.price! * (1 - offer.discountPct / 100)));
    expect(shopPrice(s, notTheirs.id)).toBe(notTheirs.price);
    const pay = payFor(s, theirs.id);
    expect(pay.credit).toBe(Math.min(s.staffCredit!, shopPrice(s, theirs.id)));
    expect(pay.credit + pay.cash).toBe(shopPrice(s, theirs.id));
    expect(payFor(s, notTheirs.id)).toEqual({ credit: 0, cash: notTheirs.price });
    const r = releaseContract(s);
    expect(r).toMatchObject({ contract: null, staffCredit: 0 });
    expect(r.contractHistory?.[0].outcome).toBe('released');
  });

  it('brings an old (event-based) contract up to date', () => {
    const old = { ...career({ level: 5 }), contract: { id: 'storm:3:0', sponsorId: 'storm', tier: 0, earned: 120, games: [200] } as never };
    const s = normaliseContract(old);
    expect(s.contract).toMatchObject({
      companyId: 'spi',
      sponsorId: 'storm',
      level: 'advisory',
      seasonsLeft: 1,
      earned: 120,
      games: [200],
    });
    expect(getBall(ball('Storm')).brand).toBe('Storm');
  });
});
