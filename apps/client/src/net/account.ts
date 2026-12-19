import { signal } from '@preact/signals';
import { api, ApiError, type User } from './api';
import { parseLook } from '@pinaction/core';
import { updateSettings } from '../settings';
import { emptyState, SaveQueue, type Op, type QueueState, type SendResult } from './saveQueue';

/**
 * Who is playing. "unconfigured" means the server has no sign-in set up yet;
 * "offline" means the server can't be reached (or there is none, e.g. `npm run dev`
 * without the server).
 */
export type AccountState =
  | { status: 'loading' }
  | { status: 'signed-in'; user: User }
  | { status: 'signed-out' }
  | { status: 'not-invited'; message: string }
  | { status: 'unconfigured' }
  | { status: 'offline' };

export const account = signal<AccountState>({ status: 'loading' });
/** Balls waiting to be uploaded, and the last upload problem (if any). */
export const saving = signal<{ pending: number; error: string | null }>({ pending: 0, error: null });
/**
 * Games (local ids) where the server's replay of a ball differed from what
 * this device showed. The game controller reloads them from the server.
 */
export const corrections = signal<ReadonlySet<string>>(new Set());

export async function refreshAccount() {
  try {
    const user = await api.me();
    account.value = { status: 'signed-in', user };
    // Your look follows your account.
    if (user.preferences.look) updateSettings({ look: parseLook(user.preferences.look) });
    void queue.flush();
  } catch (err) {
    const kind = err instanceof ApiError ? err.kind : 'offline';
    if (kind === 'not-invited') account.value = { status: 'not-invited', message: (err as Error).message };
    else account.value = { status: kind === 'signed-out' ? 'signed-out' : kind === 'unconfigured' ? 'unconfigured' : 'offline' };
  }
}

export function signedInUser(): User | null {
  const a = account.value;
  return a.status === 'signed-in' ? a.user : null;
}

const QUEUE_KEY = 'pinaction26.saveQueue.v1';

async function send(op: Op, serverId: string | undefined): Promise<SendResult> {
  try {
    if (op.type === 'create') return { ok: true, serverId: await api.createGame(op.body) };
    if (op.type === 'roll') return { ok: true, corrected: (await api.addRoll(serverId!, op.body)).corrected === true };
    await api.abandon(serverId!);
    return { ok: true };
  } catch (err) {
    if (!(err instanceof ApiError)) return { retry: true, reason: String(err) };
    if (err.kind === 'rejected') {
      // Abandoning something already finished or abandoned is fine.
      if (op.type === 'abandon' && err.status === 409) return { ok: true };
      return { reject: err.message };
    }
    return { retry: true, reason: err.message };
  }
}

export const queue = new SaveQueue({
  send,
  load: () => {
    try {
      const raw = localStorage.getItem(QUEUE_KEY);
      return raw ? ({ ...emptyState(), ...JSON.parse(raw) } as QueueState) : null;
    } catch {
      return null;
    }
  },
  save: (s) => {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(s));
    } catch {
      // Out of space: the ops stay in memory for this session.
    }
  },
  onChange: (s, err) => (saving.value = { pending: s.ops.length, error: err }),
  onCorrected: (localId) => (corrections.value = new Set([...corrections.value, localId])),
});

/** Keep retrying uploads in the background and when the connection returns. */
export function startSync() {
  saving.value = { pending: queue.pending, error: null };
  window.addEventListener('online', () => void queue.flush());
  setInterval(() => {
    if (queue.pending && account.value.status === 'signed-in') void queue.flush();
  }, 15_000);
}
