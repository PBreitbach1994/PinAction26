import type {
  Field,
  LanePrep,
  Attributes,
  HonorId,
  Ladder,
  BowlerLook,
  ContractTerms,
  PointsRow,
  TourId,
  BowlerStyle,
  CareerState,
  Layout,
  PlayerSetup,
  Release,
  ShotRecord,
  Standing,
  ThrowParams,
} from '@pinaction/core';

export interface CloudflareStatus {
  enabled: boolean;
  target?: string | null;
  lastSyncAt?: string | null;
  lastError?: string | null;
  pending?: number;
  missing?: string[];
  extra?: string[];
}

export interface OwnedBall {
  id: string;
  ballId: string;
  layout: Layout;
  /** Grit it was last resurfaced to. */
  grit: number;
  /** Games since then. */
  gamesOnCover: number;
  /** The surface now, smoothed by those games. */
  wornGrit: number;
  /** Oil soaked into the cover, 0 to 1. */
  soak: number;
}

export interface Career {
  state: CareerState;
  bowler: BowlerStyle & { meterFallTime: number };
  /** `allowed`: may be thrown in events under the contract. */
  arsenal: (OwnedBall & { allowed?: boolean })[];
  entry: {
    id: string;
    eventId: string;
    gamesBowled: number;
    gameInProgress: string | null;
    standings: Standing[];
    /** Games the player can bowl now: qualifying, then (majors, top five) their next stepladder match. */
    stillToBowl?: number;
    ladder?: Ladder | null;
  } | null;
  events: { id: string; blockedBy: string | null }[];
  /** Sponsorship offers on the table. */
  offers?: ContractTerms[];
  /** Each tour: open, or why not. */
  tours?: { id: TourId; blockedBy: string | null }[];
  /** The season's points races (top ten and you). */
  points?: Partial<Record<TourId, (PointsRow & { rank: number })[]>>;
  contractCompany?: string | null;
  /** Why your bag breaks your contract's arsenal rule, if it does. */
  arsenalRule?: string | null;
  /** Why your shoes break your contract (staff wear the company's shoes), if they do. */
  shoeRule?: string | null;
  recent: { eventId: string; place: number | null; prize: number | null; xp: number | null }[];
}
export type { Attributes };

export interface Duel {
  id: string;
  patternId: string;
  status: 'open' | 'complete' | 'declined';
  createdAt: string;
  iChallenged: boolean;
  opponent: string;
  me: { gameId: string | null; finished: boolean; score: number | null };
  them: { started: boolean; finished: boolean; score: number | null; gameId?: string | null };
  result: 'won' | 'lost' | 'tied' | null;
}

export interface LeagueSummary {
  id: string;
  name: string;
  patternId: string;
  gamesPerWeek: number;
  weeks: number;
  startDate: string;
  week: number;
  members: number;
  joined: boolean;
  /** Team league: bowlers per team. */
  teamSize?: number | null;
}
export interface LeagueTeam {
  id: string;
  name: string;
  points: number;
  pinsWithHandicap: number;
  isYours: boolean;
  members: string[];
  full: boolean;
}
export interface LeagueDetail extends Omit<LeagueSummary, 'members' | 'joined'> {
  handicapBase: number;
  handicapPct: number;
  isMember: boolean;
  isOrganiser: boolean;
  canLeave: boolean;
  inThisWeek: boolean;
  finished: boolean;
  champion: string | null;
  history: { week: number; pairs: LeaguePair[] }[];
  myHandicap: number | null;
  myGamesThisWeek: number[];
  myGameInProgress: string | null;
  thisWeek: { week: number; pairs: LeaguePair[] } | null;
  standings: {
    isYou: boolean;
    name: string;
    points: number;
    pinsWithHandicap: number;
    average: number | null;
    highGame: number;
    highSeries: number;
  }[];
  teams?: LeagueTeam[] | null;
}
export interface NewLeague {
  name: string;
  patternId: string;
  gamesPerWeek: number;
  weeks: number;
  startDate: string;
  handicapBase: number;
  handicapPct: number;
  teamSize?: number | null;
  teamName?: string;
}
export interface TournamentSummary {
  id: string;
  name: string;
  patternId: string;
  handicap: boolean;
  format?: TournamentFormat;
  status: 'registration' | 'running' | 'finished';
  entrants: number;
  joined: boolean;
  champion: string | null;
}
export interface Timing {
  count: number;
  p50: number | null;
  p95: number | null;
  max: number | null;
}

export interface ServerHealth {
  uptimeMin: number;
  cpus: number;
  load: number[];
  memory: { serverMb: number; machineFreeMb: number; machineTotalMb: number };
  dbPingMs: number;
  dbWriteMs: number;
  ballCheck: Timing;
  slowest: (Timing & { key: string })[];
}

export interface UpdateVersion {
  sha: string;
  short: string;
  message: string;
  author: string;
  date: string;
  quickChecks: 'passed' | 'running' | 'failed' | 'none';
  browserTests: 'passed' | 'running' | 'failed' | 'none';
  isCurrent: boolean;
  installable: boolean;
}

export interface UpdateStatus {
  enabled: boolean;
  current: string;
  repo: string;
  updaterInstalled: boolean;
  previous: string | null;
  error: string | null;
  versions: UpdateVersion[];
  job: {
    state: 'queued' | 'running' | 'succeeded' | 'failed';
    sha: string;
    previous: string | null;
    requestedBy: string | null;
    startedAt: string | null;
    finishedAt: string | null;
    message: string | null;
    log: string[];
  } | null;
}

export interface RecordEntry {
  name: string;
  score: number;
  date: string;
  gameIds: string[];
}

export interface HouseRecords {
  /** YYYY-MM */
  month: string;
  highGame: { allTime: RecordEntry[]; month: RecordEntry[] };
  highSeries: { allTime: RecordEntry[]; month: RecordEntry[] };
  honorRoll: (RecordEntry & { id: string })[];
}

export interface LeaguePair {
  a: string;
  b: string | null;
  pointsA: number;
  pointsB: number;
  /** Each side's finished games this week (to watch). */
  gamesA?: { id: string; score: number; bowler?: string }[];
  gamesB?: { id: string; score: number; bowler?: string }[];
}

/** A live game in progress that anyone can watch. */
export interface WatchableRoom {
  code: string;
  patternId: string;
  lane: number;
  bowlers: { name: string; score: number }[];
  frame: number;
  watchers: number;
}

export interface BracketMatch {
  game1?: string | null;
  game2?: string | null;
  id: string;
  player1: string | null;
  player2: string | null;
  score1: number | null;
  score2: number | null;
  handicap1: number;
  handicap2: number;
  winner: string | null;
  isMine: boolean;
  myGameDone: boolean;
  bye: boolean;
}
export type TournamentFormat = 'bracket' | 'stepladder';

export interface QualifyingEntry {
  name: string;
  isYou: boolean;
  score: number | null;
  handicap: number;
  total: number | null;
  gameId: string | null;
  pending: boolean;
}

export interface TournamentDetail {
  id: string;
  name: string;
  patternId: string;
  handicap: boolean;
  format?: TournamentFormat;
  qualifying?: QualifyingEntry[] | null;
  qualifyingOpen?: boolean;
  finalists?: number | null;
  myQualifier?: { matchId: string; started: boolean } | null;
  status: 'registration' | 'running' | 'finished';
  isOrganiser: boolean;
  canManage: boolean;
  champion: string | null;
  entrants: { name: string; seed: number | null; average: number | null; isYou: boolean }[];
  rounds: { round: number; name: string; matches: BracketMatch[] }[];
}
type Setup = { styleId: string; hand: string; ballId: string; release?: Release | null };

export interface Honors {
  honors: { id: HonorId; date: string; score: number; gameIds: string[] }[];
  stats: {
    games: number;
    sparePct: number | null;
    singlePinPct: number | null;
    splitPct: number | null;
    cleanGames: number;
    games200: number;
    games250: number;
    longestStreak: number;
    sevenTen: { left: number; made: number };
    /** The leaves missed most (at least twice). */
    toughestSpares: { leave: string; left: number; made: number; missed: number }[];
  };
}

/** A game to watch again: every ball with the throw that made it (see GET /api/games/:id/replay). */
export interface Replay {
  id: string;
  patternId: string;
  lane: number;
  pair: boolean;
  prep?: LanePrep | null;
  status: GameStatus;
  createdAt: string;
  players: (PlayerSetup & { slot: number; score: number | null; isMe?: boolean })[];
  completedAt?: string | null;
  balls: { seq: number; seat: number; record: ShotRecord; throw: ThrowParams | null; analysis: Record<string, unknown> | null }[];
}

/** Thin, typed wrapper around the server's /api. */

export interface User {
  id: string;
  email: string;
  displayName: string;
  preferences: { styleId?: string; hand?: 'right' | 'left'; ballId?: string; look?: BowlerLook };
  /** Can manage the player list. */
  admin: boolean;
}

export interface Member {
  email: string;
  admin: boolean;
  fromConfig: boolean;
  note: string | null;
  addedAt: string | null;
  displayName: string | null;
  lastSeenAt: string | null;
  games: number;
}

export interface Stats {
  games: number;
  average: number | null;
  highGame: number | null;
  lowGame: number | null;
  strikes: number;
  spares: number;
  opens: number;
  splits: number;
  splitsConverted: number;
  strikePct: number | null;
  recent: { score: number; completedAt: string }[];
}

export type GameStatus = 'in_progress' | 'complete' | 'abandoned';

export interface GameSummary {
  id: string;
  patternId: string;
  status: GameStatus;
  createdAt: string;
  completedAt: string | null;
  players: { slot: number; name: string; score: number | null; isMe: boolean }[];
}

/** Who I'm up against in a game. `live`: real opponents, sent only as far as I have bowled. */
export type GameField = Field & { live: boolean };

export interface GameDetail {
  id: string;
  patternId: string;
  lane: number;
  pair: boolean;
  /** Wear on the lanes and the other bowlers sharing them (events). */
  prep?: LanePrep | null;
  status: GameStatus;
  createdAt: string;
  players: (PlayerSetup & { slot: number; isMe: boolean })[];
  rolls: ShotRecord[];
}

export interface NewGame {
  patternId: string;
  lane: number;
  pair: boolean;
  players: (PlayerSetup & { isMe: boolean })[];
}

export interface RollBody {
  seq: number;
  record: ShotRecord;
  throw?: ThrowParams;
  analysis?: Record<string, number | boolean | null>;
}

/** What went wrong, in terms the app cares about. */
export class ApiError extends Error {
  constructor(
    readonly kind: 'signed-out' | 'not-invited' | 'unconfigured' | 'offline' | 'rejected' | 'server',
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      // If Cloudflare Access wants a login it answers with a redirect to its
      // login page. Don't follow it from a background request.
      redirect: 'manual',
    });
  } catch {
    throw new ApiError('offline', 0, 'Could not reach the server');
  }
  if (res.type === 'opaqueredirect') throw new ApiError('signed-out', 401, 'Sign in required');
  if (res.status === 204) return undefined as T;
  // Anything that isn't JSON (e.g. the page itself, served by a dev server
  // with no API behind it) means there is no game server here.
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) throw new ApiError('offline', res.status, 'No game server');
  const data = (await res.json()) as { error?: string } & T;
  if (res.ok) return data;
  const msg = data.error ?? res.statusText;
  if (res.status === 401) throw new ApiError(/not set up/.test(msg) ? 'unconfigured' : 'signed-out', 401, msg);
  if (res.status === 403 && /player list/.test(msg)) throw new ApiError('not-invited', 403, msg);
  if (res.status >= 500) throw new ApiError('server', res.status, msg);
  throw new ApiError('rejected', res.status, msg);
}

export const api = {
  me: () => request<{ user: User }>('GET', '/api/me').then((r) => r.user),
  updateMe: (patch: { displayName?: string; preferences?: User['preferences'] }) =>
    request<{ user: User }>('PATCH', '/api/me', patch).then((r) => r.user),
  stats: () => request<{ stats: Stats }>('GET', '/api/me/stats').then((r) => r.stats),
  honors: () => request<Honors>('GET', '/api/me/honors'),
  games: (status?: GameStatus, limit = 30) =>
    request<{ games: GameSummary[] }>('GET', `/api/games?limit=${limit}${status ? `&status=${status}` : ''}`).then((r) => r.games),
  game: (id: string) => request<{ game: GameDetail }>('GET', `/api/games/${id}`).then((r) => r.game),
  createGame: (body: NewGame) => request<{ id: string }>('POST', '/api/games', body).then((r) => r.id),
  /** The reply's `record` is the ball as saved: the server's own replay of the throw. */
  pushKey: () => request<{ publicKey: string; devices: number }>('GET', '/api/push'),
  pushSubscribe: (sub: PushSubscriptionJSON) => request<void>('POST', '/api/push/subscribe', sub),
  pushUnsubscribe: (endpoint: string) => request<void>('POST', '/api/push/unsubscribe', { endpoint }),
  pushTest: () => request<{ sent: number }>('POST', '/api/push/test'),
  serverHealth: () => request<ServerHealth>('GET', '/api/admin/health'),
  updates: () => request<UpdateStatus>('GET', '/api/admin/updates'),
  requestUpdate: (sha: string) => request<UpdateStatus>('POST', '/api/admin/updates', { sha }),
  records: () => request<HouseRecords>('GET', '/api/records'),
  liveRooms: () => request<{ rooms: WatchableRoom[] }>('GET', '/api/live/rooms').then((r) => r.rooms),
  gameField: (id: string) => request<{ field: GameField | null }>('GET', `/api/games/${id}/field`).then((r) => r.field),
  replay: (id: string) => request<{ replay: Replay }>('GET', `/api/games/${id}/replay`).then((r) => r.replay),
  addRoll: (id: string, body: RollBody) =>
    request<{ duplicate: boolean; complete: boolean; verified: boolean; corrected: boolean; record: ShotRecord }>(
      'POST',
      `/api/games/${id}/rolls`,
      body,
    ),
  abandon: (id: string) => request<void>('POST', `/api/games/${id}/abandon`),
  members: () => request<{ members: Member[]; playerList: boolean; cloudflare: CloudflareStatus }>('GET', '/api/admin/members'),
  cloudflareSync: () => request<{ cloudflare: CloudflareStatus }>('POST', '/api/admin/cloudflare/sync'),
  cloudflareImport: () => request<{ added: number; cloudflare: CloudflareStatus }>('POST', '/api/admin/cloudflare/import'),
  // Career
  career: () => request<{ career: Career | null }>('GET', '/api/career').then((r) => r.career),
  startCareer: (styleId: string, hand: 'right' | 'left', age?: number) =>
    request<{ career: Career }>('POST', '/api/career', { styleId, hand, age }).then((r) => r.career),
  setCareerRelease: (release: Release | null) =>
    request<{ career: Career }>('PUT', '/api/career/release', { release }).then((r) => r.career),
  buyShoes: (shoeId: string) => request<{ career: Career }>('POST', '/api/career/shoes', { shoeId }).then((r) => r.career),
  buyShoePart: (shoeId: string, partId: string) =>
    request<{ career: Career }>('POST', '/api/career/shoes/part', { shoeId, partId }).then((r) => r.career),
  wearShoes: (f: { shoeId: string; soleId: string; heelId: string }) =>
    request<{ career: Career }>('POST', '/api/career/shoes/wear', f).then((r) => r.career),
  skipWeek: () => request<{ career: Career }>('POST', '/api/career/week', {}).then((r) => r.career),
  setAge: (age: number) => request<{ career: Career }>('POST', '/api/career/age', { age }).then((r) => r.career),
  signContract: (offerId: string) => request<{ career: Career }>('POST', '/api/career/contract', { offerId }).then((r) => r.career),
  releaseContract: () => request<{ career: Career }>('POST', '/api/career/contract/release', {}).then((r) => r.career),
  spendPoints: (points: Partial<Record<'accuracy' | 'power' | 'revs' | 'control', number>>) =>
    request<{ career: Career }>('POST', '/api/career/points', points).then((r) => r.career),
  buyBall: (ballId: string, layout: Layout, grit?: number) =>
    request<{ career: Career }>('POST', '/api/career/balls', { ballId, layout, grit }).then((r) => r.career),
  deoil: (id: string) => request<{ career: Career }>('POST', `/api/career/balls/${id}/deoil`).then((r) => r.career),
  resurface: (id: string, grit: number) =>
    request<{ career: Career }>('POST', `/api/career/balls/${id}/resurface`, { grit }).then((r) => r.career),
  redrill: (id: string, layout: Layout) =>
    request<{ career: Career }>('POST', `/api/career/balls/${id}/redrill`, { layout }).then((r) => r.career),
  sellBall: (id: string) => request<{ career: Career }>('DELETE', `/api/career/balls/${id}`).then((r) => r.career),
  enterEvent: (eventId: string) => request<{ career: Career }>('POST', '/api/career/entry', { eventId }).then((r) => r.career),
  withdraw: () => request<{ career: Career }>('POST', '/api/career/entry/withdraw').then((r) => r.career),
  startEventGame: () => request<{ id: string }>('POST', '/api/career/entry/game').then((r) => r.id),
  // Duels
  players: () => request<{ players: { id: string; name: string }[] }>('GET', '/api/players').then((r) => r.players),
  duels: () => request<{ duels: Duel[] }>('GET', '/api/duels').then((r) => r.duels),
  createDuel: (opponentId: string, patternId: string) =>
    request<{ id: string }>('POST', '/api/duels', { opponentId, patternId }).then((r) => r.id),
  duelGame: (id: string, setup: Setup) => request<{ id: string }>('POST', `/api/duels/${id}/game`, setup).then((r) => r.id),
  declineDuel: (id: string) => request<void>('POST', `/api/duels/${id}/decline`),

  // Leagues
  leagues: () => request<{ leagues: LeagueSummary[] }>('GET', '/api/leagues').then((r) => r.leagues),
  league: (id: string) => request<{ league: LeagueDetail }>('GET', `/api/leagues/${id}`).then((r) => r.league),
  createLeague: (l: NewLeague) => request<{ id: string }>('POST', '/api/leagues', l).then((r) => r.id),
  joinLeague: (id: string, team: { teamId?: string; teamName?: string } = {}) => request<void>('POST', `/api/leagues/${id}/join`, team),
  leaveLeague: (id: string) => request<void>('POST', `/api/leagues/${id}/leave`),
  deleteLeague: (id: string) => request<void>('DELETE', `/api/leagues/${id}`),
  onlineTodo: () =>
    request<{ todo: { duels: number; leagues: number; tournaments: number; total: number } }>('GET', '/api/online/todo').then(
      (r) => r.todo,
    ),
  leagueGame: (id: string, setup: Setup) => request<{ id: string }>('POST', `/api/leagues/${id}/game`, setup).then((r) => r.id),

  // Tournaments
  tournaments: () => request<{ tournaments: TournamentSummary[] }>('GET', '/api/tournaments').then((r) => r.tournaments),
  tournament: (id: string) => request<{ tournament: TournamentDetail }>('GET', `/api/tournaments/${id}`).then((r) => r.tournament),
  createTournament: (t: { name: string; patternId: string; handicap: boolean; format?: TournamentFormat }) =>
    request<{ id: string }>('POST', '/api/tournaments', t).then((r) => r.id),
  joinTournament: (id: string) => request<void>('POST', `/api/tournaments/${id}/join`),
  leaveTournament: (id: string) => request<void>('POST', `/api/tournaments/${id}/leave`),
  deleteTournament: (id: string) => request<void>('DELETE', `/api/tournaments/${id}`),
  walkover: (id: string, matchId: string, winner: 1 | 2) =>
    request<void>('POST', `/api/tournaments/${id}/matches/${matchId}/walkover`, { winner }),
  closeQualifying: (id: string) => request<void>('POST', `/api/tournaments/${id}/close-qualifying`),
  startTournament: (id: string) => request<void>('POST', `/api/tournaments/${id}/start`),
  matchGame: (id: string, matchId: string, setup: Setup) =>
    request<{ id: string }>('POST', `/api/tournaments/${id}/matches/${matchId}/game`, setup).then((r) => r.id),
  // Challenges
  challengeBests: () => request<{ bests: Record<string, number> }>('GET', '/api/challenges').then((r) => r.bests),
  challengeAttempt: (id: string, standing: number[][]) =>
    request<{ score: number; previousBest: number | null; newBest: boolean }>(
      'POST',
      `/api/challenges/${encodeURIComponent(id)}/attempts`,
      { standing },
    ),
  leaderboard: (id: string) =>
    request<{ leaderboard: { name: string; score: number }[] }>('GET', `/api/challenges/${encodeURIComponent(id)}/leaderboard`).then(
      (r) => r.leaderboard,
    ),
  addMembers: (emails: string[], admin: boolean) => request<{ added: number }>('POST', '/api/admin/members', { emails, admin }),
  setAdmin: (email: string, admin: boolean) => request<void>('PATCH', `/api/admin/members/${encodeURIComponent(email)}`, { admin }),
  removeMember: (email: string) => request<void>('DELETE', `/api/admin/members/${encodeURIComponent(email)}`),
};

/** Splits pasted text (commas, spaces, new lines, "Name <a@b.c>") into email addresses. */
export function parseEmails(text: string): string[] {
  const found = text.match(/[^\s,;<>"']+@[^\s,;<>"']+/g) ?? [];
  return [...new Set(found.map((e) => e.toLowerCase()))];
}
