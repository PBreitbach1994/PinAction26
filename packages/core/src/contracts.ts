import { getBall } from './balls';
import type { CareerState, EventDef, EventOutcome } from './career';
import { hashSeed, seededRandom } from './random';

/**
 * Career sponsorship contracts with the ball companies.
 *
 * Once a bowler gets noticed (level 3, or two events played), sponsors
 * offer contracts sized to the tier they bowl at. A contract runs for a
 * number of events and pays a signing bonus, a fee for every event, and
 * bonuses for a win or a top-three finish, plus a discount on the brand's
 * balls in the pro shop. In return, the bowler throws the sponsor's ball:
 * at least 90% of the event's throws with a reactive (non-plastic) ball must
 * be that brand (spare balls don't count). An event that breaks this is
 * unpaid and a strike; two strikes end the contract. Finishing it with the
 * target average earns a renewal offer on better terms.
 *
 * All pure and deterministic, so the server can check every step.
 */

export interface Sponsor {
  id: string;
  /** The brand name, as in the ball catalogue. */
  brand: string;
  /** Kit colours (jersey, accent) to wear if you like. */
  kit: [string, string];
}

export const SPONSORS: Sponsor[] = [
  { id: 'storm', brand: 'Storm', kit: ['#111111', '#f6c90e'] },
  { id: 'roto-grip', brand: 'Roto Grip', kit: ['#c1121f', '#111111'] },
  { id: 'hammer', brand: 'Hammer', kit: ['#111111', '#e63946'] },
  { id: 'brunswick', brand: 'Brunswick', kit: ['#1d3557', '#f1faee'] },
  { id: 'motiv', brand: 'Motiv', kit: ['#3a0ca3', '#4cc9f0'] },
  { id: 'ebonite', brand: 'Ebonite', kit: ['#2b2d42', '#ef233c'] },
  { id: 'columbia-300', brand: 'Columbia 300', kit: ['#023e8a', '#ffd60a'] },
  { id: '900-global', brand: '900 Global', kit: ['#0b0b0b', '#2ec4b6'] },
  { id: 'dv8', brand: 'DV8', kit: ['#06d6a0', '#111111'] },
  { id: 'radical', brand: 'Radical', kit: ['#7209b7', '#f72585'] },
  { id: 'track', brand: 'Track', kit: ['#495057', '#fb8500'] },
];

export function getSponsor(id: string): Sponsor | undefined {
  return SPONSORS.find((s) => s.id === id);
}

/** What the deal is called at each tier. */
const STAFF = ['Pro shop staff', 'City staff', 'Regional staff', 'Regional staff', 'National staff', 'Tour staff'];
/** Fee per event at each tier. */
const FEE = [25, 60, 140, 300, 700, 1600];
/** The average to aim for over the contract, at each tier. */
const GOAL = [150, 170, 185, 195, 205, 215];
/** How many reactive-ball throws must be the sponsor's brand. */
export const BRAND_SHARE = 0.9;
/** Strikes (events without the sponsor's ball) before the contract ends. */
export const MAX_STRIKES = 2;

export interface ContractTerms {
  /** Unique for this offer. */
  id: string;
  sponsorId: string;
  title: string;
  tier: number;
  events: number;
  signingBonus: number;
  perEvent: number;
  winBonus: number;
  topThreeBonus: number;
  discountPct: number;
  goalAverage: number;
  /** A renewal of a contract completed with its goal met. */
  renewal?: boolean;
}

export interface ActiveContract extends ContractTerms {
  eventsDone: number;
  strikes: number;
  earned: number;
  /** Game scores bowled under the contract (for the goal average). */
  games: number[];
}

export interface ContractRecord {
  sponsorId: string;
  title: string;
  events: number;
  earned: number;
  outcome: 'completed' | 'goal met' | 'released' | 'ended (ball rule)';
}

/** The tier a bowler bowls at: the highest their level has opened. */
export function playingTier(level: number, minLevels: number[]): number {
  let t = 0;
  minLevels.forEach((min, i) => {
    if (level >= min) t = i;
  });
  return t;
}

/** Whether sponsors have noticed this bowler yet. */
export function noticed(state: Pick<CareerState, 'level' | 'eventsPlayed'>): boolean {
  return state.level >= 3 || state.eventsPlayed >= 2;
}

/**
 * The offers on the table now (none while a contract runs). They change
 * after every event. A contract finished with its goal met comes back as a
 * renewal on better terms.
 */
export function contractOffers(state: CareerState, tierMinLevels: number[]): ContractTerms[] {
  if (state.contract || !noticed(state)) return [];
  const tier = playingTier(state.level, tierMinLevels);
  const rand = seededRandom(hashSeed(`offers:${state.eventsPlayed}:${state.level}:${state.eventsWon}`));
  // Winners get better deals.
  const form = 1 + Math.min(0.5, state.eventsWon * 0.05);
  const pool = [...SPONSORS];
  const offers: ContractTerms[] = [];
  const count = 2 + (rand() < 0.5 ? 1 : 0);
  const make = (sponsor: Sponsor, boost: number, renewal: boolean): ContractTerms => {
    const fee = Math.round((FEE[tier] * form * boost * (0.85 + rand() * 0.3)) / 5) * 5;
    const events = 3 + Math.floor(rand() * 4);
    return {
      id: `${sponsor.id}:${state.eventsPlayed}:${tier}${renewal ? ':r' : ''}`,
      sponsorId: sponsor.id,
      title: `${sponsor.brand} ${STAFF[tier]}`,
      tier,
      events,
      signingBonus: fee * 2,
      perEvent: fee,
      winBonus: fee * 3,
      topThreeBonus: fee,
      discountPct: Math.min(40, 10 + tier * 4 + (renewal ? 5 : 0)),
      goalAverage: GOAL[tier] + Math.round((rand() - 0.5) * 10),
      ...(renewal ? { renewal: true } : {}),
    };
  };
  const last = state.contractHistory?.[0];
  if (last?.outcome === 'goal met') {
    const s = getSponsor(last.sponsorId);
    if (s) {
      offers.push(make(s, 1.25, true));
      pool.splice(pool.indexOf(s), 1);
    }
  }
  while (offers.length < count && pool.length) {
    const s = pool.splice(Math.floor(rand() * pool.length), 1)[0];
    offers.push(make(s, 1, false));
  }
  return offers;
}

/** Signs an offer: the signing bonus is paid at once. */
export function signContract(state: CareerState, offerId: string, tierMinLevels: number[]): CareerState {
  if (state.contract) throw new Error('You already have a contract');
  const offer = contractOffers(state, tierMinLevels).find((o) => o.id === offerId);
  if (!offer) throw new Error('That offer is no longer on the table');
  return {
    ...state,
    money: state.money + offer.signingBonus,
    contract: { ...offer, eventsDone: 0, strikes: 0, earned: offer.signingBonus, games: [] },
  };
}

/** Ends the contract early (no penalty, but no more pay). */
export function releaseContract(state: CareerState): CareerState {
  const c = state.contract;
  if (!c) throw new Error('No contract to end');
  return { ...state, contract: null, contractHistory: record(state, c, 'released') };
}

function record(state: CareerState, c: ActiveContract, outcome: ContractRecord['outcome']): ContractRecord[] {
  return [
    { sponsorId: c.sponsorId, title: c.title, events: c.eventsDone, earned: c.earned, outcome },
    ...(state.contractHistory ?? []),
  ].slice(0, 10);
}

/** Did an event's throws keep to the deal? `ballIds` are the ball of every throw in the event. */
export function keptBallRule(contract: Pick<ContractTerms, 'sponsorId'>, ballIds: string[]): boolean {
  const brand = getSponsor(contract.sponsorId)?.brand;
  const reactive = ballIds.filter((id) => getBall(id).coverstock !== 'plastic');
  if (!reactive.length) return false;
  return reactive.filter((id) => getBall(id).brand === brand).length / reactive.length >= BRAND_SHARE;
}

export function contractAverage(c: Pick<ActiveContract, 'games'>): number | null {
  return c.games.length ? Math.floor(c.games.reduce((a, b) => a + b, 0) / c.games.length) : null;
}

export interface ContractPayout {
  kept: boolean;
  fee: number;
  bonus: number;
  /** The contract ended with this event. */
  ended: ContractRecord['outcome'] | null;
}

/**
 * After an event under contract: pays (if the ball rule was kept), counts a
 * strike (if not), and ends the contract when it runs out or on the second
 * strike.
 */
export function applyContractEvent(
  state: CareerState,
  _ev: EventDef,
  outcome: Pick<EventOutcome, 'place'>,
  ballIds: string[],
  games: number[],
): { state: CareerState; payout: ContractPayout | null } {
  const c = state.contract;
  if (!c) return { state, payout: null };
  const kept = keptBallRule(c, ballIds);
  const fee = kept ? c.perEvent : 0;
  const bonus = kept ? (outcome.place === 1 ? c.winBonus : outcome.place <= 3 ? c.topThreeBonus : 0) : 0;
  const next: ActiveContract = {
    ...c,
    eventsDone: c.eventsDone + 1,
    strikes: c.strikes + (kept ? 0 : 1),
    earned: c.earned + fee + bonus,
    games: kept ? [...c.games, ...games] : c.games,
  };
  let ended: ContractRecord['outcome'] | null = null;
  if (next.strikes >= MAX_STRIKES) ended = 'ended (ball rule)';
  else if (next.eventsDone >= next.events) ended = (contractAverage(next) ?? 0) >= next.goalAverage ? 'goal met' : 'completed';
  const s: CareerState = { ...state, money: state.money + fee + bonus, contract: ended ? null : next };
  if (ended) s.contractHistory = record(state, next, ended);
  return { state: s, payout: { kept, fee, bonus, ended } };
}

/** The discount (percent) on a ball for this bowler: their sponsor's brand is cheaper. */
export function contractDiscount(state: Pick<CareerState, 'contract'>, ballId: string): number {
  const c = state.contract;
  return c && getSponsor(c.sponsorId)?.brand === getBall(ballId).brand ? c.discountPct : 0;
}

/** The pro shop price of a ball for this bowler, from its list price. */
export function shopPrice(state: Pick<CareerState, 'contract'>, ballId: string, listPrice = getBall(ballId).price ?? 0): number {
  return Math.round(listPrice * (1 - contractDiscount(state, ballId) / 100));
}
