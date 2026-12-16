import type { ShotEvent } from '@pinaction/core';

export interface Celebration {
  title: string;
  subtitle?: string;
  tone: 'epic' | 'good' | 'meh' | 'bad';
  /** 0..1, drives the crowd sound and confetti. */
  intensity: number;
}

/** Picks the headline for a shot from its events (most exciting first). */
export function celebrationFor(events: ShotEvent[], streak: number, pins: number): Celebration | null {
  const has = (e: ShotEvent) => events.includes(e);
  if (has('perfect')) return { title: 'PERFECT GAME!', subtitle: '300', tone: 'epic', intensity: 1 };
  if (has('bagger')) return { title: `${streak}-BAGGER!`, subtitle: `${streak} strikes in a row`, tone: 'epic', intensity: 0.95 };
  if (has('hambone')) return { title: 'HAMBONE!', subtitle: 'Four in a row', tone: 'epic', intensity: 0.9 };
  if (has('turkey')) return { title: 'TURKEY!', subtitle: 'Three in a row', tone: 'epic', intensity: 0.85 };
  if (has('double')) return { title: 'DOUBLE!', tone: 'good', intensity: 0.7 };
  if (has('strike')) return { title: 'STRIKE!', tone: 'good', intensity: 0.6 };
  if (has('split-converted')) return { title: 'SPLIT CONVERTED!', subtitle: 'Now that is skill', tone: 'epic', intensity: 0.8 };
  if (has('spare')) return { title: 'SPARE!', tone: 'good', intensity: 0.35 };
  if (has('split')) return { title: 'SPLIT', subtitle: `${pins} down`, tone: 'bad', intensity: 0 };
  if (has('gutter')) return { title: 'GUTTER BALL', tone: 'bad', intensity: 0 };
  if (has('miss')) return { title: 'MISS', tone: 'bad', intensity: 0 };
  return null;
}
