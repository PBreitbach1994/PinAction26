import { signal } from '@preact/signals';
import type { Release } from '@pinaction/core';
import type { BagBall } from '../game/session';
import { settings, type SetupPlayer } from '../settings';
import { api, type Career } from './api';

/**
 * Who you bowl as in online games (live rooms, duels, leagues, tournaments):
 * your career bowler with their arsenal (each ball as drilled and surfaced,
 * spare ball included) and measured release, or your bowler from Play.
 * Career attributes don't apply online: everyone bowls on their own numbers.
 */
export interface OnlineBowler {
  source: 'career' | 'play';
  styleId: string;
  hand: 'right' | 'left';
  ballId: string;
  release: Release | null;
  bag: BagBall[];
}

/** The signed-in user's career, once loaded (null: no career). */
export const careerForOnline = signal<Career | null | undefined>(undefined);

export async function loadCareerForOnline() {
  try {
    careerForOnline.value = await api.career();
  } catch {
    careerForOnline.value = null;
  }
}

export function playBowler(): SetupPlayer {
  return settings.value.players.find((p) => p.isMe) ?? settings.value.players[0];
}

export function onlineBowler(): OnlineBowler {
  const c = careerForOnline.value;
  if (settings.value.onlineBowler === 'career' && c && c.arsenal.length) {
    const bag = c.arsenal.map((b) => ({ ballId: b.ballId, layout: b.layout, grit: b.wornGrit, soak: b.soak }));
    return { source: 'career', styleId: c.state.styleId, hand: c.state.hand, ballId: bag[0].ballId, release: c.state.release ?? null, bag };
  }
  const p = playBowler();
  const bag = p.bag?.length ? p.bag : [{ ballId: p.ballId }];
  return { source: 'play', styleId: p.styleId, hand: p.hand, ballId: bag[0].ballId, release: p.release ?? null, bag };
}
