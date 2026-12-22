import type { BallSpec } from '../src/balls';

/** Checks and formats new catalogue entries (see docs/CATALOGUE.md). Used by scripts/addBalls.ts. */

const BRANDS = ['Storm', 'Roto Grip', '900 Global', 'Brunswick', 'DV8', 'Radical', 'Hammer', 'Track', 'Columbia 300', 'Ebonite', 'Motiv'];
const COVERS = ['plastic', 'urethane', 'pearl-reactive', 'hybrid-reactive', 'solid-reactive'];
const TEXTS = ['name', 'description', 'coverstockName', 'coreName', 'finish'] as const;
const FIELDS = [
  'id',
  'brand',
  'name',
  'coverstock',
  'grit',
  'rg',
  'differential',
  'weightLb',
  'colors',
  'description',
  'coverstockName',
  'coreName',
  'coreType',
  'massBias',
  'finish',
  'year',
  'price',
  'sourceUrl',
  'specFrom',
] as const;

type Candidate = Partial<Record<(typeof FIELDS)[number], unknown>>;

const same = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]/g, '') === b.toLowerCase().replace(/[^a-z0-9]/g, '');
const within = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

/** Everything wrong with a new entry (empty: fine to add). */
export function ballProblems(b: Candidate, existing: Pick<BallSpec, 'id' | 'brand' | 'name'>[], thisYear: number): string[] {
  const e: string[] = [];
  const missing = FIELDS.filter((f) => !(f in b));
  if (missing.length) return [`missing ${missing.join(', ')}`];
  const extra = Object.keys(b).filter((k) => !(FIELDS as readonly string[]).includes(k));
  if (extra.length) e.push(`unknown fields ${extra.join(', ')}`);
  if (typeof b.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(b.id)) e.push('id is not kebab-case');
  if (!BRANDS.includes(b.brand as string)) e.push(`brand ${String(b.brand)}`);
  if (!COVERS.includes(b.coverstock as string)) e.push(`coverstock ${String(b.coverstock)}`);
  for (const t of TEXTS) if (typeof b[t] !== 'string' || !b[t].trim() || b[t].length > 400) e.push(`${t} is not a short text`);
  if (!within(b.rg, 2.4, 2.85)) e.push(`rg ${String(b.rg)} (2.4 to 2.85)`);
  if (!within(b.differential, 0, 0.07)) e.push(`differential ${String(b.differential)} (0 to 0.07)`);
  if (b.coreType === 'symmetric') {
    if (b.massBias !== null) e.push('a symmetric core has massBias null');
  } else if (b.coreType === 'asymmetric') {
    if (!within(b.massBias, 0, 0.04)) e.push(`massBias ${String(b.massBias)} (0 to 0.04)`);
  } else e.push('coreType');
  if (!within(b.grit, 300, 6000)) e.push(`grit ${String(b.grit)} (300 to 6000)`);
  if (b.weightLb !== 15) e.push('specs must be for the 15 lb ball');
  if (!Array.isArray(b.colors) || b.colors.length !== 3 || !b.colors.every((c) => /^#[0-9a-f]{6}$/i.test(String(c))))
    e.push('colors must be three #rrggbb');
  if (!within(b.year, 2005, thisYear)) e.push(`year ${String(b.year)}: not on sale yet?`);
  if (!within(b.price, 40, b.coverstock === 'plastic' ? 100 : 320)) e.push(`price ${String(b.price)}`);
  if (typeof b.sourceUrl !== 'string' || !/^https:\/\/[^\s'"<>]+$/.test(b.sourceUrl)) e.push('sourceUrl must be an https link');
  if (b.specFrom !== 'manufacturer' && b.specFrom !== 'retailer') e.push('specFrom');
  if (existing.some((x) => x.id === b.id)) e.push('id already used');
  if (existing.some((x) => same(x.brand ?? '', String(b.brand)) && same(x.name, String(b.name)))) e.push('already in the catalogue');
  return e;
}

const literal = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(literal).join(', ')}]`
    : typeof v === 'string'
      ? `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\s+/g, ' ')}'`
      : String(v);

/** catalogue.ts with the entries appended. Existing entries are never touched. */
export function appendBalls(source: string, balls: Candidate[]): string {
  const end = source.lastIndexOf('];');
  if (end < 0) throw new Error('catalogue.ts has no list to add to');
  const text = balls.map((b) => `  {\n${FIELDS.map((f) => `    ${f}: ${literal(b[f])},\n`).join('')}  },\n`).join('');
  return source.slice(0, end) + text + source.slice(end);
}
