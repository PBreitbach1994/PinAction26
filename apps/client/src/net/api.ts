import type { PlayerSetup, ShotRecord, ThrowParams } from '@pinaction/core';

/** Thin, typed wrapper around the server's /api. */

export interface User {
  id: string;
  email: string;
  displayName: string;
  preferences: { styleId?: string; hand?: 'right' | 'left'; ballId?: string };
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

export interface GameDetail {
  id: string;
  patternId: string;
  status: GameStatus;
  createdAt: string;
  players: (PlayerSetup & { slot: number; isMe: boolean })[];
  rolls: ShotRecord[];
}

export interface NewGame {
  patternId: string;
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
  games: (status?: GameStatus, limit = 30) =>
    request<{ games: GameSummary[] }>('GET', `/api/games?limit=${limit}${status ? `&status=${status}` : ''}`).then((r) => r.games),
  game: (id: string) => request<{ game: GameDetail }>('GET', `/api/games/${id}`).then((r) => r.game),
  createGame: (body: NewGame) => request<{ id: string }>('POST', '/api/games', body).then((r) => r.id),
  addRoll: (id: string, body: RollBody) => request<{ duplicate: boolean; complete: boolean }>('POST', `/api/games/${id}/rolls`, body),
  abandon: (id: string) => request<void>('POST', `/api/games/${id}/abandon`),
  members: () => request<{ members: Member[]; playerList: boolean }>('GET', '/api/admin/members'),
  addMembers: (emails: string[], admin: boolean) => request<{ added: number }>('POST', '/api/admin/members', { emails, admin }),
  setAdmin: (email: string, admin: boolean) => request<void>('PATCH', `/api/admin/members/${encodeURIComponent(email)}`, { admin }),
  removeMember: (email: string) => request<void>('DELETE', `/api/admin/members/${encodeURIComponent(email)}`),
};

/** Splits pasted text (commas, spaces, new lines, "Name <a@b.c>") into email addresses. */
export function parseEmails(text: string): string[] {
  const found = text.match(/[^\s,;<>"']+@[^\s,;<>"']+/g) ?? [];
  return [...new Set(found.map((e) => e.toLowerCase()))];
}
