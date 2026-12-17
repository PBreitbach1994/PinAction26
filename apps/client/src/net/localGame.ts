import type { LaneSurfaceId, LaneTopography, ShotRecord } from '@pinaction/core';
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
  /** The lane's tilt and crown (absent = flat). */
  topography?: LaneTopography;
  /** The lane's surface (absent = synthetic). */
  surfaceId?: LaneSurfaceId;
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
