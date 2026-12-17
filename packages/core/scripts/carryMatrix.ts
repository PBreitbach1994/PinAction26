/**
 * Controlled pin carry matrix: a rolling ball hits the rack at a given board
 * (hand-relative; 17.5 = pocket, 20 = head-on, 22.5 = Brooklyn pocket) and
 * entry angle. Each cell averages small offsets around the board.
 *   npx tsx scripts/carryMatrix.ts [speedMph]
 */
import { createOilGrid, getOilPattern, initPhysics, LaneSim } from '../src';

const R = await initPhysics();
const speed = Number(process.argv[2] ?? 16);
const angles = [0, 2, 4, 6, 8];
const offsets = [-0.2, -0.1, 0, 0.1, 0.2];
const leaves = new Map<string, number>();
console.log(`Impact ${speed} mph. Strike % by board at the head pin (rows) and entry angle (columns):`);
console.log('board ' + angles.map((a) => `${a}°`.padStart(6)).join(''));
const rows: Record<string, number[]> = {};
for (let board = 14.5; board <= 23; board += 0.5) {
  const row: number[] = [];
  for (const angle of angles) {
    let s = 0;
    for (const o of offsets) {
      const sim = new LaneSim(R, createOilGrid(getOilPattern('house-40')));
      const r = sim.simulatePinHit({ board: board + o, entryAngleDeg: angle, speedMph: speed });
      sim.dispose();
      if (r.standing.length === 0) s++;
      else if (Math.abs(board - 17.5) <= 1) leaves.set(r.standing.join('-'), (leaves.get(r.standing.join('-')) ?? 0) + 1);
    }
    row.push(Math.round((100 * s) / offsets.length));
  }
  rows[board.toFixed(1)] = row;
  console.log(board.toFixed(1).padEnd(6) + row.map((v) => `${v}%`.padStart(6)).join(''));
}
console.log(
  'Leaves near the pocket (16.5-18.5):',
  [...leaves.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([k, v]) => `${k}×${v}`)
    .join(', '),
);
