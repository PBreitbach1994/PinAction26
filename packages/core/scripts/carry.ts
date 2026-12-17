/**
 * Pin carry report: bowls many full shots (a tweener's real throws, varied
 * line, speed and revs) and tabulates the strike rate by where the ball met
 * the pins (board, hand-relative; 17.5 is the pocket) and its entry angle.
 *   npx tsx scripts/carry.ts
 */
import { createOilGrid, getOilPattern, initPhysics, LaneSim, type ThrowParams } from '../src';

const R = await initPhysics();
const base: ThrowParams = {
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
type Cell = { n: number; strikes: number; leaves: Map<string, number> };
const cells = new Map<string, Cell>();
const boardBucket = (b: number) => (b < 15.5 ? '<15.5' : b > 20.5 ? '>20.5' : (Math.round(b * 2) / 2).toFixed(1));
const angleBucket = (a: number) => (a < 2 ? '0-2' : a < 4 ? '2-4' : a < 5.5 ? '4-5.5' : a < 7 ? '5.5-7' : '7+');
let total = 0;
const t0 = performance.now();
for (const laydown of [10, 14, 18, 22, 26]) {
  for (let target = laydown - 9; target <= laydown - 1; target += 0.5) {
    for (const [speed, revs] of [
      [16, 300],
      [17.5, 360],
      [19, 420],
    ]) {
      const sim = new LaneSim(R, createOilGrid(getOilPattern('house-40')));
      sim.setPins(LaneSim.fullRack());
      const r = sim.simulateShot({ ...base, laydownBoard: laydown, targetBoard: target, speedMph: speed, revRpm: revs });
      sim.dispose();
      const a = r.analysis;
      if (a.gutter || a.boardAtPins < 12 || a.boardAtPins > 23) continue;
      total++;
      const key = `${boardBucket(a.boardAtPins)}|${angleBucket(a.entryAngleDeg)}`;
      const c = cells.get(key) ?? { n: 0, strikes: 0, leaves: new Map() };
      c.n++;
      if (r.standing.length === 0) c.strikes++;
      else {
        const k = r.standing.join('-');
        c.leaves.set(k, (c.leaves.get(k) ?? 0) + 1);
      }
      cells.set(key, c);
    }
  }
}
const boards = ['<15.5', '15.5', '16.0', '16.5', '17.0', '17.5', '18.0', '18.5', '19.0', '19.5', '20.0', '20.5', '>20.5'];
const angles = ['0-2', '2-4', '4-5.5', '5.5-7', '7+'];
console.log(`${total} shots in ${((performance.now() - t0) / 1000).toFixed(0)} s. Strike % (n) by board at the head pin and entry angle:`);
console.log('board   ' + angles.map((a) => a.padStart(12)).join(''));
for (const b of boards) {
  const row = angles.map((a) => {
    const c = cells.get(`${b}|${a}`);
    return (c ? `${Math.round((100 * c.strikes) / c.n)}% (${c.n})` : '').padStart(12);
  });
  if (row.some((x) => x.trim())) console.log(b.padEnd(8) + row.join(''));
}
const leaves = new Map<string, number>();
for (const c of cells.values()) for (const [k, v] of c.leaves) leaves.set(k, (leaves.get(k) ?? 0) + v);
console.log(
  'Most common leaves:',
  [...leaves.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([k, v]) => `${k}×${v}`)
    .join(', '),
);
