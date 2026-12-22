import type { LanePrep, ShotRecord } from '@pinaction/core';
import type { ClientPlayer } from '../game/session';

/**
 * The game in progress, saved on this device after every ball, so a reload
 * or a closed tab never loses it (signed in or not).
 */
export interface LocalGame {
  localId: string;
  patternId: string;
  players: ClientPlayer[];
  records: ShotRecord[];
  /** Whether it is also being saved to the server. */
  synced: boolean;
  startedAt: string;
  /** Lane 1-24 (its tilt, crown and surface); 0 or absent = flat. The server stores it too. */
  lane?: number;
  /** Alternate between `lane` and `lane + 1` each frame. */
  pair?: boolean;
  /** Wear on the lanes and the other bowlers sharing them (events; from the server). */
  prep?: LanePrep | null;
}

const KEY = 'pinaction26.currentGame.v1';

export function loadLocalGame(storage: Pick<Storage, 'getItem'> = localStorage): LocalGame | null {
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return null;
    const g = JSON.parse(raw) as LocalGame;
    return g && Array.isArray(g.records) && Array.isArray(g.players) && g.players.length ? g : null;
  } catch {
    return null;
  }
}

export function saveLocalGame(game: LocalGame | null, storage: Pick<Storage, 'setItem' | 'removeItem'> = localStorage) {
  try {
    if (game) storage.setItem(KEY, JSON.stringify(game));
    else storage.removeItem(KEY);
  } catch {
    // Storage full or unavailable: the server copy (if any) still has it.
  }
}

export function newLocalId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
