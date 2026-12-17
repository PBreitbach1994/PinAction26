/**
 * Lane transition report: the same throw bowled again and again on one lane
 * (oil wear and carry-down build up), printing where it meets the pins.
 *   npx tsx scripts/transition.ts [pattern] [shots]
 */
import { applyBreakdown, createOilGrid, getOilPattern, initPhysics, LaneSim, toShotRecord, FEET, type ThrowParams } from '../src';

const R = await initPhysics();
const pattern = process.argv[2] ?? 'house-40';
const shots = Number(process.argv[3] ?? 30);
const grid = createOilGrid(getOilPattern(pattern));
const t: ThrowParams = {
  hand: 'right',
  ballId: 'hybrid-benchmark',
  laydownBoard: 14,
  targetBoard: 9,
  speedMph: 17.5,
  revRpm: 360,
  axisRotationDeg: 45,
  axisTiltDeg: 14,
  launchErrorDeg: 0,
};
const total = () => grid.units.reduce((s, r) => s + r.reduce((a, b) => a + b, 0), 0);
const backEnd = () => grid.units.slice(grid.def.length, FEET).reduce((s, r) => s + r.reduce((a, b) => a + b, 0), 0);
const start = total();
for (let i = 1; i <= shots; i++) {
  const sim = new LaneSim(R, grid);
  sim.setPins([]);
  const a = sim.simulateToPins(t);
  const rec = toShotRecord(sim.result());
  sim.dispose();
  applyBreakdown(grid, rec.track);
  if (i === 1 || i % 5 === 0)
    console.log(
      `shot ${String(i).padStart(2)}: board at pins ${a.boardAtPins.toFixed(1)}, breakpoint ${a.breakpointBoard.toFixed(1)} @ ${a.breakpointFt.toFixed(0)} ft, entry ${a.entryAngleDeg.toFixed(1)}°  | oil left ${((100 * total()) / start).toFixed(1)}%, back end ${backEnd().toFixed(2)}`,
    );
}
