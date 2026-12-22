import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CATALOGUE } from '../src';
import { appendBalls, ballProblems } from '../scripts/ballIntake';

const good = {
  id: 'storm-test-ball',
  brand: 'Storm',
  name: "Tester's Ball",
  coverstock: 'solid-reactive',
  grit: 2000,
  rg: 2.5,
  differential: 0.05,
  weightLb: 15,
  colors: ['#112233', '#445566', '#778899'],
  description: 'A ball for tests.',
  coverstockName: 'Test Solid',
  coreName: 'Test Core',
  coreType: 'symmetric',
  massBias: null,
  finish: '2000-grit Abralon',
  year: 2026,
  price: 240,
  sourceUrl: 'https://example.com/ball',
  specFrom: 'manufacturer',
};
const problems = (patch: Record<string, unknown>) => ballProblems({ ...good, ...patch }, CATALOGUE, 2026).join('; ');

describe('adding balls to the catalogue', () => {
  it('accepts a complete entry and every ball already in it', () => {
    expect(problems({})).toBe('');
    for (const b of CATALOGUE) {
      // A few older balls have no published year.
      const all = { ...b, year: b.year ?? 2020, specFrom: b.specFrom ?? 'manufacturer', massBias: b.massBias ?? null };
      expect(ballProblems(all, [], 2026), b.id).toEqual([]);
    }
  });

  it('refuses missing, impossible or duplicate specs', () => {
    const without: Record<string, unknown> = { ...good };
    delete without.rg;
    expect(ballProblems(without, CATALOGUE, 2026)).toEqual(['missing rg']);
    expect(problems({ rg: 3.1 })).toMatch(/rg/);
    expect(problems({ differential: null })).toMatch(/differential/);
    expect(problems({ weightLb: 16 })).toMatch(/15 lb/);
    expect(problems({ coreType: 'asymmetric' })).toMatch(/massBias/);
    expect(problems({ sourceUrl: 'http://example.com' })).toMatch(/https/);
    expect(problems({ year: 2027 })).toMatch(/not on sale/);
    expect(problems({ id: CATALOGUE[0].id })).toMatch(/already used/);
    expect(problems({ brand: CATALOGUE[0].brand, name: CATALOGUE[0].name!.toUpperCase() })).toMatch(/already in/);
  });

  it('appends without touching what is there, and escapes text', () => {
    const src = readFileSync(new URL('../src/catalogue.ts', import.meta.url), 'utf8');
    const out = appendBalls(src, [good]);
    expect(out.startsWith(src.slice(0, src.lastIndexOf('];')))).toBe(true);
    expect(out).toContain("name: 'Tester\\'s Ball',");
    expect(out.trimEnd().endsWith('];')).toBe(true);
  });
});
