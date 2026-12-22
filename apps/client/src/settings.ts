import { signal, effect } from '@preact/signals';
import type { PlayerSetup } from '@pinaction/core';
import { DEFAULT_LOOK, HOUSE_SHOES, parseFootwear, parseLook, type BowlerLook, type Footwear } from '@pinaction/core';
import type { BagBall } from './game/session';

/** A bowler in game setup; isMe marks the signed-in user. */
export type SetupPlayer = PlayerSetup & { isMe?: boolean; bag?: BagBall[] };

export type Quality = 'low' | 'high';
/** Automatic: start high and step down if the device can't keep up. */
export type QualitySetting = Quality | 'auto';

export interface Settings {
  /** Which defaults these settings have been through (see parseSettings). */
  version: number;
  sound: boolean;
  volume: number; // 0..1
  showOil: boolean;
  showAimLine: boolean;
  /** Show the bowler walking up and releasing the ball. */
  showBowler: boolean;
  quality: QualitySetting;
  patternId: string;
  /** Lane number (its tilt and crown), or 0 for a perfectly flat practice lane. */
  lane: number;
  /** The bowling center (how the place looks; see CENTERS). */
  centerId: string;
  /** Bowl on a pair of lanes, alternating each frame. */
  pair: boolean;
  /** Who you bowl as online: your career bowler and arsenal, or your bowler from Play. */
  onlineBowler: 'career' | 'play';
  players: SetupPlayer[];
  /** How you look on the approach (jersey...); kept with your account when signed in. */
  look: BowlerLook;
  /** Shoes for play and online games (career shoes are bought in the pro shop). */
  footwear: Footwear;
}

const KEY = 'pinaction26.settings.v1';

const VERSION = 3;

export const DEFAULT_SETTINGS: Settings = {
  version: VERSION,
  sound: true,
  volume: 0.7,
  showOil: false,
  showAimLine: true,
  showBowler: true,
  quality: 'auto',
  patternId: 'house-40',
  lane: 7,
  centerId: 'neon-nights',
  pair: true,
  onlineBowler: 'career',
  look: DEFAULT_LOOK,
  footwear: { ...HOUSE_SHOES },
  players: [{ name: 'Player 1', styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers: false, isMe: true }],
};

/** Merges stored settings over the defaults, ignoring anything malformed. */
export function parseSettings(raw: string | null): Settings {
  if (!raw) return structuredClone(DEFAULT_SETTINGS);
  try {
    const data = JSON.parse(raw) as Partial<Settings>;
    const merged = { ...structuredClone(DEFAULT_SETTINGS), ...data };
    if (!Array.isArray(merged.players) || merged.players.length === 0) merged.players = structuredClone(DEFAULT_SETTINGS.players);
    merged.look = parseLook(merged.look);
    merged.footwear = parseFootwear(merged.footwear);
    // Before Automatic existed everyone had High stored without choosing it: they get Automatic.
    if (!data.version) merged.quality = merged.quality === 'low' ? 'low' : 'auto';
    // Bowling on a pair, left lane then right, became the normal way to play.
    if (!data.version) {
      merged.pair = true;
      merged.lane ||= DEFAULT_SETTINGS.lane;
    }
    merged.version = VERSION;
    if (!['auto', 'high', 'low'].includes(merged.quality)) merged.quality = 'auto';
    return merged;
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

function load(): Settings {
  try {
    return parseSettings(localStorage.getItem(KEY));
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export const settings = signal<Settings>(load());

effect(() => {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings.value));
  } catch {
    // Storage can be unavailable (private mode); settings then last for the session.
  }
});

export function updateSettings(patch: Partial<Settings>) {
  settings.value = { ...settings.value, ...patch };
}
