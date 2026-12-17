import { hashSeed } from './random';

/**
 * Bowling centers: where a game is bowled. Purely how it looks and feels
 * (walls, lights, masking units); the lane's physics comes from its lane
 * number (topography.ts), whichever center it is in. All original, made-up
 * places.
 */
export interface Center {
  id: string;
  name: string;
  description: string;
}

export const CENTERS: Center[] = [
  { id: 'neon-nights', name: 'Neon Nights Bowl', description: 'Late-night lanes under pink and cyan neon.' },
  { id: 'maple-grove', name: 'Maple Grove Lanes', description: 'A classic family center: wood paneling, bright lights, league banners.' },
  { id: 'orbit-cosmic', name: 'Orbit Cosmic Bowl', description: 'Blacklight bowling: glowing lanes, planets and stars.' },
  { id: 'starlite-72', name: "Starlite '72", description: 'A retro alley in orange, brown and gold, unchanged since 1972.' },
  { id: 'championship-arena', name: 'Championship Arena', description: 'A TV-ready tournament stage with bright lights and a grandstand.' },
];

export function getCenter(id: string | undefined): Center {
  return CENTERS.find((c) => c.id === id) ?? CENTERS[0];
}

/**
 * The center a career event is held at. Pro tour events are at the arena;
 * the rest are spread over the other centers, fixed by the event id.
 */
export function centerForEvent(eventId: string, tier: number): Center {
  if (tier >= 5) return getCenter('championship-arena');
  const local = CENTERS.filter((c) => c.id !== 'championship-arena');
  return local[hashSeed(eventId) % local.length];
}
