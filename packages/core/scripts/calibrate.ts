/**
 * Fits the physics constants to measured shots.
 *
 *   npx tsx packages/core/scripts/calibrate.ts shots.csv [--axis-rotation 45] [--axis-tilt 14]
 *     [--ball storm-ion-max] [--pattern house-40] [--hand right] [--lane-surface synthetic]
 *
 * The flags fill in what the file doesn't have (Specto, for instance, doesn't
 * measure axis rotation or tilt). The script first prints which column it
 * read each field from: check it the first time you use a tracker's file.
 *
 * See docs/PHYSICS.md ("Calibrating against real shots") and
 * docs/calibration-template.csv for the CSV columns.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { currentParams, evaluate, fit, initPhysics, type ShotDefaults } from '../src/index';
import { parseShotsCsvWithMapping } from '../src/calibrate';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && !args[args.indexOf(a) - 1]?.startsWith('--'));
if (!file) {
  console.error('Usage: npx tsx packages/core/scripts/calibrate.ts shots.csv [--axis-rotation 45] [--axis-tilt 14] ...');
  process.exit(1);
}
const defaults: ShotDefaults = {};
for (let i = 0; i < args.length; i++) {
  const m = /^--(axis-rotation|axis-tilt|ball|pattern|hand|lane-surface)$/.exec(args[i]);
  if (m) defaults[m[1].replace('-', '_') as keyof ShotDefaults] = args[++i];
}
const { shots, mapping } = parseShotsCsvWithMapping(readFileSync(file, 'utf8'), defaults);
console.log('Columns read:');
for (const m of mapping) console.log(`  ${m.field.padEnd(17)} <- "${m.header}"${m.converted ? ` (${m.converted})` : ''}`);
for (const [k, v] of Object.entries(defaults)) console.log(`  ${k.padEnd(17)} <- ${v} (from the command line)`);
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
