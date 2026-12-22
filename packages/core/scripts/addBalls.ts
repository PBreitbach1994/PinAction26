/**
 * Adds new balls to the catalogue from a JSON file ({ "balls": [...] }).
 * Checks every entry first and adds nothing if any has a problem.
 *   npx tsx packages/core/scripts/addBalls.ts new.json           (check only)
 *   npx tsx packages/core/scripts/addBalls.ts new.json --write
 * The whole procedure, with where the specs come from: docs/CATALOGUE.md
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { BALLS } from '../src/balls';
import { appendBalls, ballProblems } from './ballIntake';

const [file, flag] = process.argv.slice(2);
if (!file) throw new Error('usage: addBalls.ts new.json [--write]');
const { balls } = JSON.parse(readFileSync(file, 'utf8')) as { balls: Record<string, unknown>[] };
if (!Array.isArray(balls) || !balls.length) throw new Error('no balls in the file');

const known: { id: string; brand?: string; name: string }[] = [...BALLS];
let bad = 0;
for (const b of balls) {
  const problems = ballProblems(b, known as typeof BALLS, new Date().getFullYear());
  console.log(`${problems.length ? 'PROBLEM' : 'ok     '} ${String(b.id)}${problems.length ? `: ${problems.join('; ')}` : ''}`);
  if (problems.length) bad++;
  else known.push({ id: String(b.id), brand: String(b.brand), name: String(b.name) });
}
if (bad) {
  console.error(`${bad} of ${balls.length} have problems: nothing was added`);
  process.exit(1);
}
if (flag === '--write') {
  const path = new URL('../src/catalogue.ts', import.meta.url);
  writeFileSync(path, appendBalls(readFileSync(path, 'utf8'), balls));
  console.log(
    `Added ${balls.length}. Now run: npx tsx packages/core/scripts/ratings.ts && npx prettier --write packages/core/src && npm run check`,
  );
}
