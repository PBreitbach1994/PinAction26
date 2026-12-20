import { BALLS, getBall } from './balls';
import type { Broadcast, CareerState, EventDef, EventOutcome, TourId } from './career';
import { hashSeed, seededRandom } from './random';
import { NATIONAL_LEVEL, REGIONAL_LEVEL, tourAccess } from './tours';

/**
 * Career staff contracts with the ball companies, modelled on real staff
 * agreements.
 *
 * A contract is with a company (its family of brands), with one primary
 * brand, at a staff level: Pro Shop / Advisory, Regional, National or Pro.
 * It runs for one or two seasons and gives:
 *   - a staff budget each season, paid in two halves (season start and
 *     mid-season), spent on the company's balls in the pro shop and lost if
 *     unspent at the end of the season;
 *   - staff pricing on the company's balls;
 *   - performance incentives: TV stepladder finishes (by place, more for
 *     majors and bigger broadcasts), titles, a televised or streamed 300,
 *     Player and Rookie of the Year;
 *   - at the Pro level, a retainer paid at the end of each season.
 * In return it is exclusive: in career events only the company's balls can be
 * thrown (spare ball included, unless the company makes no plastic ball; all do today),
 * and at least half of the company balls in your bag must be your primary
 * brand. Finish the contract with its target average and the company offers
 * to renew, at a higher level if you've earned it.
 *
 * Pure and deterministic, so the server checks every step.
 */

export interface Company {
  id: string;
  name: string;
  /** Every brand the company owns (staff may throw any of them). */
  brands: string[];
}

export const COMPANIES: Company[] = [
  { id: 'spi', name: 'Storm Products (SPI)', brands: ['Storm', 'Roto Grip', '900 Global'] },
  { id: 'brunswick', name: 'Brunswick Bowling', brands: ['Brunswick', 'DV8', 'Radical', 'Hammer', 'Track', 'Columbia 300', 'Ebonite'] },
  { id: 'motiv', name: 'Motiv', brands: ['Motiv'] },
];

export interface Sponsor {
  id: string;
  /** The brand name, as in the ball catalogue. */
  brand: string;
  companyId: string;
  /** Kit colours (jersey, accent): staff wear the primary brand's colours. */
  kit: [string, string];
}

export const SPONSORS: Sponsor[] = [
  { id: 'storm', brand: 'Storm', companyId: 'spi', kit: ['#0e8f8a', '#111111'] },
  { id: 'roto-grip', brand: 'Roto Grip', companyId: 'spi', kit: ['#c1121f', '#111111'] },
  { id: '900-global', brand: '900 Global', companyId: 'spi', kit: ['#e8a317', '#111111'] },
  { id: 'brunswick', brand: 'Brunswick', companyId: 'brunswick', kit: ['#1d3557', '#f1faee'] },
  { id: 'dv8', brand: 'DV8', companyId: 'brunswick', kit: ['#06d6a0', '#111111'] },
  { id: 'radical', brand: 'Radical', companyId: 'brunswick', kit: ['#7209b7', '#f72585'] },
  { id: 'hammer', brand: 'Hammer', companyId: 'brunswick', kit: ['#111111', '#e63946'] },
  { id: 'track', brand: 'Track', companyId: 'brunswick', kit: ['#495057', '#fb8500'] },
  { id: 'columbia-300', brand: 'Columbia 300', companyId: 'brunswick', kit: ['#023e8a', '#ffd60a'] },
  { id: 'ebonite', brand: 'Ebonite', companyId: 'brunswick', kit: ['#2b2d42', '#ef233c'] },
  { id: 'motiv', brand: 'Motiv', companyId: 'motiv', kit: ['#3a0ca3', '#4cc9f0'] },
];

export function getSponsor(id: string): Sponsor | undefined {
  return SPONSORS.find((s) => s.id === id);
}
export function getCompany(id: string): Company | undefined {
  return COMPANIES.find((c) => c.id === id);
}
export function companyOfBrand(brand: string): Company | undefined {
  return COMPANIES.find((c) => c.brands.includes(brand));
}

export type StaffLevel = 'advisory' | 'regional' | 'national' | 'pro';
export const STAFF_LEVELS: StaffLevel[] = ['advisory', 'regional', 'national', 'pro'];
export const LEVEL_INFO: Record<StaffLevel, { name: string; budget: number; discountPct: number; retainer: number; goal: number }> = {
  advisory: { name: 'Pro Shop / Advisory Staff', budget: 250, discountPct: 30, retainer: 0, goal: 185 },
  regional: { name: 'Regional Staff', budget: 750, discountPct: 35, retainer: 0, goal: 200 },
  national: { name: 'National Staff', budget: 2000, discountPct: 40, retainer: 0, goal: 210 },
  pro: { name: 'Pro Staff', budget: 5000, discountPct: 45, retainer: 10000, goal: 215 },
};

/**
 * Incentives for a TV stepladder finish, by place (1st..5th): bigger
 * broadcasts and majors pay more. Shaped like a real staff agreement's
 * schedule.
 */
export const STEPLADDER_INCENTIVES: Record<Broadcast, { standard: number[]; major: number[] }> = {
  network: { standard: [10000, 6000, 4000, 3000, 2000], major: [15000, 6000, 4000, 3000, 2000] },
  affiliate: { standard: [6000, 3000, 2000, 1500, 1000], major: [9000, 3000, 2000, 1500, 1000] },
  livestream: { standard: [3000, 2000, 1500, 1000, 500], major: [4500, 2000, 1500, 1000, 500] },
};
/** Other performance incentives. */
export const OTHER_INCENTIVES = {
  televised300: 5000,
  streamed300: 1000,
  regionalTitle: 500,
  seniorTitle: 250,
  poy: { national: 10000, senior: 2500, regional: 1000, amateur: 0 } as Record<TourId, number>,
  roy: 1000,
};

export interface ContractTerms {
  /** Unique for this offer. */
  id: string;
  companyId: string;
  /** The primary brand (a sponsor id). */
  sponsorId: string;
  title: string;
  level: StaffLevel;
  seasons: number;
  /** Staff credit each season (two halves). */
  budget: number;
  /** Cash at the end of each season (Pro staff). */
  retainer: number;
  discountPct: number;
  goalAverage: number;
  renewal?: boolean;
}

export interface Incentive {
  label: string;
  amount: number;
  season: number;
}

export interface ActiveContract extends ContractTerms {
  seasonsLeft: number;
  /** Credit and cash received so far. */
  earned: number;
  /** Game scores bowled under the contract (for the target average). */
  games: number[];
  /** Incentives paid, newest first. */
  incentives: Incentive[];
  /** Mid-season half of the budget paid this season. */
  secondHalfPaid?: boolean;
}

export interface ContractRecord {
  sponsorId: string;
  title: string;
  /** Seasons served (older records counted events). */
  events: number;
  earned: number;
  outcome: 'completed' | 'goal met' | 'released' | 'ended (ball rule)';
}

/** Whether sponsors have noticed this bowler yet. */
export function noticed(state: Pick<CareerState, 'level' | 'eventsPlayed'>): boolean {
  return state.level >= 3 || state.eventsPlayed >= 2;
}

/** The highest staff level a bowler can be offered now. */
export function eligibleLevel(state: CareerState): StaffLevel | null {
  if (!noticed(state)) return null;
  const titles = state.titles ?? {};
  const poy = (state.seasonHistory ?? []).some((r) => r.awards.some((a) => a.includes('Player of the Year')));
  if (!tourAccess(state, 'national') && ((titles.national ?? 0) >= 2 || (state.majors ?? 0) >= 1 || poy)) return 'pro';
  if (!tourAccess(state, 'national') && ((titles.national ?? 0) >= 1 || state.level >= NATIONAL_LEVEL + 4 || state.nationalCard))
    return 'national';
  if (!tourAccess(state, 'regional') && ((titles.regional ?? 0) >= 1 || state.level >= REGIONAL_LEVEL + 4)) return 'regional';
  return 'advisory';
}

function seasonNumber(state: CareerState): number {
  return state.season?.number ?? 1;
}

function makeTerms(
  company: Company,
  sponsor: Sponsor,
  level: StaffLevel,
  seasons: number,
  rand: () => number,
  id: string,
  renewal = false,
): ContractTerms {
  const info = LEVEL_INFO[level];
  const boost = renewal ? 1.25 : 1;
  return {
    id,
    companyId: company.id,
    sponsorId: sponsor.id,
    title: `${sponsor.brand} ${info.name}`,
    level,
    seasons,
    budget: Math.round((info.budget * boost * (0.9 + rand() * 0.2)) / 50) * 50,
    retainer: Math.round((info.retainer * boost) / 500) * 500,
    discountPct: Math.min(50, info.discountPct + (renewal ? 5 : 0)),
    goalAverage: info.goal + Math.round((rand() - 0.5) * 8),
    ...(renewal ? { renewal: true } : {}),
  };
}

/**
 * The offers on the table (none while a contract runs): each company offers
 * the highest level you've earned, with one of its brands as your primary.
 * They change after every event. A contract finished with its target met
 * comes back as a renewal, a level up if you've earned it.
 */
export function contractOffers(state: CareerState): ContractTerms[] {
  if (state.contract) return [];
  const level = eligibleLevel(state);
  if (!level) return [];
  const rand = seededRandom(hashSeed(`offers:${seasonNumber(state)}:${state.eventsPlayed}:${state.level}`));
  const offers: ContractTerms[] = [];
  const last = state.contractHistory?.[0];
  const renewFrom = last?.outcome === 'goal met' ? getSponsor(last.sponsorId) : undefined;
  for (const company of COMPANIES) {
    const brands = SPONSORS.filter((s) => s.companyId === company.id);
    const renewing = renewFrom?.companyId === company.id;
    const sponsor = renewing ? renewFrom! : brands[Math.floor(rand() * brands.length)];
    const seasons = 1 + (rand() < 0.5 ? 1 : 0);
    offers.push(
      makeTerms(
        company,
        sponsor,
        level,
        seasons,
        rand,
        `${company.id}:${sponsor.id}:${level}:${seasonNumber(state)}:${state.eventsPlayed}${renewing ? ':r' : ''}`,
        renewing,
      ),
    );
  }
  return offers;
}

/** Signs an offer: the first half of the season's staff budget comes at once. */
export function signContract(state: CareerState, offerId: string): CareerState {
  if (state.contract) throw new Error('You already have a contract');
  const offer = contractOffers(state).find((o) => o.id === offerId);
  if (!offer) throw new Error('That offer is no longer on the table');
  const half = Math.round(offer.budget / 2);
  const midSeasonPassed = (state.season?.week ?? 1) > MID_SEASON_WEEK;
  return {
    ...state,
    staffCredit: half,
    contract: {
      ...offer,
      seasonsLeft: offer.seasons,
      earned: half,
      games: [],
      incentives: [],
      // Signed after mid-season: the season's second half isn't due this season.
      secondHalfPaid: midSeasonPassed,
    },
  };
}

/** Ends the contract early: no more pay, and the staff credit goes. */
export function releaseContract(state: CareerState): CareerState {
  const c = state.contract;
  if (!c) throw new Error('No contract to end');
  return { ...state, contract: null, staffCredit: 0, contractHistory: record(state, c, 'released') };
}

function record(state: CareerState, c: ActiveContract, outcome: ContractRecord['outcome']): ContractRecord[] {
  return [
    { sponsorId: c.sponsorId, title: c.title, events: c.seasons - c.seasonsLeft, earned: c.earned, outcome },
    ...(state.contractHistory ?? []),
  ].slice(0, 10);
}

/** Does the company make a plastic (spare) ball? If not, any spare ball is allowed. */
export function makesPlastic(company: Company): boolean {
  return BALLS.some((b) => company.brands.includes(b.brand) && b.coverstock === 'plastic');
}

/** May this ball be thrown in career events under the contract? */
export function ballAllowed(contract: Pick<ContractTerms, 'companyId'> | null | undefined, ballId: string): boolean {
  if (!contract) return true;
  const company = getCompany(contract.companyId);
  if (!company) return true;
  const ball = getBall(ballId);
  if (company.brands.includes(ball.brand)) return true;
  return ball.coverstock === 'plastic' && !makesPlastic(company);
}

/**
 * The arsenal rule: of the company's balls in your bag, at least half must
 * be your primary brand. Returns why not, or null.
 */
export function arsenalRule(contract: ContractTerms | null | undefined, ballIds: string[]): string | null {
  if (!contract) return null;
  const company = getCompany(contract.companyId);
  const primary = getSponsor(contract.sponsorId)?.brand;
  if (!company || !primary) return null;
  const theirs = ballIds.filter((id) => company.brands.includes(getBall(id).brand));
  if (!theirs.length) return `Your contract: carry at least one ${company.name} ball`;
  const share = theirs.filter((id) => getBall(id).brand === primary).length / theirs.length;
  return share >= 0.5 ? null : `Your contract: at least half the ${company.name} balls in your bag must be ${primary}`;
}

export function contractAverage(c: Pick<ActiveContract, 'games'>): number | null {
  return c.games.length ? Math.floor(c.games.reduce((a, b) => a + b, 0) / c.games.length) : null;
}

/** The incentives an event earns under a contract. */
export function eventIncentives(ev: EventDef, outcome: Pick<EventOutcome, 'place'>, ladderGames: number[], season: number): Incentive[] {
  const out: Incentive[] = [];
  if (ev.stepladder && ev.broadcast && outcome.place <= 5 && ladderGames.length > 0) {
    const table = STEPLADDER_INCENTIVES[ev.broadcast][ev.major ? 'major' : 'standard'];
    out.push({
      label: `${ev.name}: ${ordinal(outcome.place)} in the ${ev.broadcast === 'livestream' ? 'streamed' : 'TV'} final`,
      amount: table[outcome.place - 1],
      season,
    });
  }
  if (outcome.place === 1 && ev.tour === 'regional')
    out.push({ label: `${ev.name}: regional title`, amount: OTHER_INCENTIVES.regionalTitle, season });
  if (outcome.place === 1 && ev.tour === 'senior')
    out.push({ label: `${ev.name}: senior title`, amount: OTHER_INCENTIVES.seniorTitle, season });
  if (ladderGames.includes(300) && ev.broadcast)
    out.push(
      ev.broadcast === 'livestream'
        ? { label: `${ev.name}: streamed 300 game`, amount: OTHER_INCENTIVES.streamed300, season }
        : { label: `${ev.name}: televised 300 game`, amount: OTHER_INCENTIVES.televised300, season },
    );
  return out;
}

/**
 * After an event under contract: pays its incentives (cash) and counts its
 * games towards the target average. (The ball rule is enforced throw by throw,
 * so a finished event always kept to it.)
 */
export function applyContractEvent(
  state: CareerState,
  ev: EventDef,
  outcome: Pick<EventOutcome, 'place'>,
  qualifying: number[],
  ladderGames: number[] = [],
): { state: CareerState; paid: Incentive[] } {
  const c = state.contract;
  if (!c) return { state, paid: [] };
  const paid = eventIncentives(ev, outcome, ladderGames, seasonNumber(state));
  const total = paid.reduce((a, b) => a + b.amount, 0);
  return {
    state: {
      ...state,
      money: state.money + total,
      contract: {
        ...c,
        earned: c.earned + total,
        games: [...c.games, ...qualifying, ...ladderGames],
        incentives: [...paid, ...c.incentives].slice(0, 30),
      },
    },
    paid,
  };
}

/** The week the second half of the staff budget is paid. */
export const MID_SEASON_WEEK = 9;

/** Mid-season: the second half of the staff budget. Call when the week changes. */
export function contractMidSeason(state: CareerState): CareerState {
  const c = state.contract;
  if (!c || c.secondHalfPaid || (state.season?.week ?? 0) < MID_SEASON_WEEK) return state;
  const half = Math.round(c.budget / 2);
  return { ...state, staffCredit: (state.staffCredit ?? 0) + half, contract: { ...c, secondHalfPaid: true, earned: c.earned + half } };
}

/**
 * The end of a season under contract: Player and Rookie of the Year
 * incentives, the retainer, unspent staff credit is lost, and the contract
 * counts down; a new season's first budget half if it continues.
 * `awards` from tours.ts advanceWeek.
 */
export function contractSeasonEnd(state: CareerState, awards: { tour: TourId; kind: 'poy' | 'roy' }[], endedSeason: number): CareerState {
  const c = state.contract;
  if (!c) return state;
  const paid: Incentive[] = [];
  for (const a of awards) {
    const amount = a.kind === 'poy' ? OTHER_INCENTIVES.poy[a.tour] : OTHER_INCENTIVES.roy;
    if (amount)
      paid.push({
        label: `${a.tour[0].toUpperCase()}${a.tour.slice(1)} ${a.kind === 'poy' ? 'Player' : 'Rookie'} of the Year`,
        amount,
        season: endedSeason,
      });
  }
  if (c.retainer) paid.push({ label: `Season ${endedSeason} retainer`, amount: c.retainer, season: endedSeason });
  const cash = paid.reduce((a, b) => a + b.amount, 0);
  const next: ActiveContract = {
    ...c,
    seasonsLeft: c.seasonsLeft - 1,
    earned: c.earned + cash,
    incentives: [...paid, ...c.incentives].slice(0, 30),
    secondHalfPaid: false,
  };
  const base: CareerState = { ...state, money: state.money + cash, staffCredit: 0 };
  if (next.seasonsLeft <= 0) {
    const met = (contractAverage(next) ?? 0) >= next.goalAverage;
    return { ...base, contract: null, contractHistory: record(base, { ...next, seasonsLeft: 0 }, met ? 'goal met' : 'completed') };
  }
  const half = Math.round(next.budget / 2);
  return { ...base, staffCredit: half, contract: { ...next, earned: next.earned + half } };
}

/** The discount (percent) on a ball for this bowler: their company's balls are at staff price. */
export function contractDiscount(state: Pick<CareerState, 'contract'>, ballId: string): number {
  const c = state.contract;
  return c && getCompany(c.companyId)?.brands.includes(getBall(ballId).brand) ? c.discountPct : 0;
}

/** The pro shop price of a ball for this bowler, from its list price. */
export function shopPrice(state: Pick<CareerState, 'contract'>, ballId: string, listPrice = getBall(ballId).price ?? 0): number {
  return Math.round(listPrice * (1 - contractDiscount(state, ballId) / 100));
}

/** How a purchase is paid: staff credit first (company balls only), then money. */
export function payFor(state: CareerState, ballId: string, listPrice?: number): { credit: number; cash: number } {
  const price = shopPrice(state, ballId, listPrice);
  const credit = contractDiscount(state, ballId) > 0 ? Math.min(state.staffCredit ?? 0, price) : 0;
  return { credit, cash: price - credit };
}

/**
 * Brings a contract from before companies and levels up to date (it keeps
 * its sponsor; its level from its tier).
 */
export function normaliseContract(state: CareerState): CareerState {
  const c = state.contract as (ActiveContract & { tier?: number }) | null | undefined;
  if (!c || (c as Partial<ActiveContract>).level) return state;
  const sponsor = getSponsor(c.sponsorId) ?? SPONSORS[0];
  const tier = c.tier ?? 0;
  const level: StaffLevel = tier >= 5 ? 'pro' : tier >= 4 ? 'national' : tier >= 2 ? 'regional' : 'advisory';
  const company = getCompany(sponsor.companyId)!;
  const terms = makeTerms(company, sponsor, level, 1, seededRandom(hashSeed(`migrate:${c.id}`)), `${c.id}:migrated`);
  return {
    ...state,
    staffCredit: state.staffCredit ?? Math.round(terms.budget / 2),
    contract: { ...terms, seasonsLeft: 1, earned: c.earned ?? 0, games: c.games ?? [], incentives: [], secondHalfPaid: false },
  };
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]);
}
