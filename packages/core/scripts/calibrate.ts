/**
 * Fits the physics constants to measured shots.
 *
 *   npx tsx packages/core/scripts/calibrate.ts shots.csv
 *
 * See docs/PHYSICS.md ("Calibrating against real shots") and
 * docs/calibration-template.csv for the CSV columns.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { currentParams, evaluate, fit, initPhysics, parseShotsCsv } from '../src/index';

const file = process.argv[2];
if (!file) {
  console.error('Usage: npx tsx packages/core/scripts/calibrate.ts shots.csv');
  process.exit(1);
}
const shots = parseShotsCsv(readFileSync(file, 'utf8'));
const R = await initPhysics();
console.log(`${shots.length} shots. Current constants:`, currentParams());
const before = evaluate(R, shots);
const result = fit(R, shots, { onStep: (loss) => console.log(`  error ${loss.toFixed(2)}`) });
const after = evaluate(R, shots);
console.log(`\nError ${result.startLoss.toFixed(2)} -> ${result.loss.toFixed(2)}`);
console.log('Fitted constants:', result.params);
console.log('\nShot            field             observed  before   after');
after.residuals.forEach((r, i) => {
  const b = before.residuals[i];
  console.log(
    `${r.id.padEnd(15)} ${r.field.padEnd(17)} ${r.observed.toFixed(1).padStart(7)} ${b.simulated.toFixed(1).padStart(7)} ${r.simulated.toFixed(1).padStart(7)}`,
  );
});
const out = file.replace(/\.csv$/i, '') + '.fit.json';
writeFileSync(out, JSON.stringify(result.params, null, 2));
console.log(`\nWrote ${out}. To adopt it, copy the values into src/contact.ts (CONTACT and COVER_PHYSICS),`);
console.log('then re-run scripts/ratings.ts and the tests.');
