/**
 * How a bowler looks on the approach: jersey colours and pattern, a number
 * on the back, trousers, shoes and skin tone. Purely cosmetic. Stored with
 * the account (so it follows you between devices) and shown to others in
 * live games.
 */

export const JERSEY_PATTERNS = ['solid', 'stripes', 'sleeves', 'panel', 'sash'] as const;
export type JerseyPattern = (typeof JERSEY_PATTERNS)[number];

export const PATTERN_NAMES: Record<JerseyPattern, string> = {
  solid: 'Solid',
  stripes: 'Hoops',
  sleeves: 'Contrast sleeves',
  panel: 'Retro bowling shirt',
  sash: 'Sash',
};

export interface BowlerLook {
  /** Main jersey colour (#rrggbb). */
  jersey: string;
  /** Second colour: hoops, sleeves, panel, sash, the number. */
  accent: string;
  pattern: JerseyPattern;
  /** Number on the back, or null for none. */
  number: number | null;
  /** The name over the number, if any (a few letters). */
  backName: string;
  pants: string;
  shoes: string;
  skin: string;
}

export const DEFAULT_LOOK: BowlerLook = {
  jersey: '#ff3d7f',
  accent: '#ffffff',
  pattern: 'solid',
  number: null,
  backName: '',
  pants: '#1d2233',
  shoes: '#f2f2f2',
  skin: '#d9a27a',
};

/** Quick picks in the editor (any colour can be chosen). */
export const JERSEY_COLOURS = [
  '#ff3d7f',
  '#2de2e6',
  '#ffd23f',
  '#3a86ff',
  '#8338ec',
  '#06d6a0',
  '#ef233c',
  '#111111',
  '#f8f9fa',
  '#fb5607',
];
export const SKIN_TONES = ['#f1c9a5', '#e0ac7e', '#d9a27a', '#b97a56', '#8d5a3b', '#5c3a24'];

const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v: unknown, fallback: string) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : fallback);

/** A look from anything (stored data, another player): unknown or bad fields fall back to the defaults. */
export function parseLook(raw: unknown): BowlerLook {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const n = r.number;
  return {
    jersey: hex(r.jersey, DEFAULT_LOOK.jersey),
    accent: hex(r.accent, DEFAULT_LOOK.accent),
    pattern: JERSEY_PATTERNS.includes(r.pattern as JerseyPattern) ? (r.pattern as JerseyPattern) : DEFAULT_LOOK.pattern,
    number: typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 99 ? n : null,
    backName:
      typeof r.backName === 'string'
        ? r.backName
            .toUpperCase()
            .replace(/[^A-Z .'-]/g, '')
            .trim()
            .slice(0, 12)
        : '',
    pants: hex(r.pants, DEFAULT_LOOK.pants),
    shoes: hex(r.shoes, DEFAULT_LOOK.shoes),
    skin: hex(r.skin, DEFAULT_LOOK.skin),
  };
}
