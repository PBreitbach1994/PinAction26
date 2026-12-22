/**
 * Lane traffic report: what the same shot does on a pair after N games by a
 * group of bowlers, and which lines still reach the pocket.
 *   npx tsx scripts/traffic.ts [pattern] [bowlers]
 */
import { createOilGrid, cloneOilGrid, FEET, getOilPattern, initPhysics, LaneSim, wearBefore, type ThrowParams } from '../src';

const R = await initPhysics();
const def = getOilPattern(process.argv[2] ?? 'house-40');
const bowlers = Number(process.argv[3] ?? 5);
const shot = (laydownBoard: number, targetBoard: number): ThrowParams => ({
  hand: 'right',
  ballId: 'hybrid-benchmark',
  laydownBoard,
  targetBoard,
  speedMph: 17.5,
  revRpm: 360,
  axisRotationDeg: 45,
  axisTiltDeg: 14,
  launchErrorDeg: 0,
});
const total = (g: { units: Float32Array[] }, from = 0, to = FEET) =>
  g.units.slice(from, to).reduce((s, r) => s + r.reduce((a, b) => a + b, 0), 0);
console.log(`${def.name}, ${bowlers} bowlers on the pair`);
for (const games of [0, 1, 2, 3, 5, 7]) {
  const fresh = createOilGrid(def);
  const oils = [fresh, cloneOilGrid(fresh)];
  const before = total(fresh);
  const t0 = performance.now();
  wearBefore(oils, { seed: 7, bowlers, gamesBefore: games });
  const ms = performance.now() - t0;
  const at = (l: number, t: number) => {
    const sim = new LaneSim(R, oils[0]);
    sim.setPins([]);
    const a = sim.simulateToPins(shot(l, t));
    sim.dispose();
    return a;
  };
  const same = at(14, 9);
  // Where can this ball still be played to the pocket from?
  const lines: string[] = [];
  for (let l = 11; l <= 35; l += 4) {
    let lo = 1;
    let hi = 32;
    // Further left at the arrows ends further left at the pins: bisect for board 17.5.
    for (let i = 0; i < 7; i++) {
      const mid = (lo + hi) / 2;
      if (at(l, mid).boardAtPins < 17.5) lo = mid;
      else hi = mid;
    }
    const t = (lo + hi) / 2;
    const a = at(l, t);
    if (Math.abs(a.boardAtPins - 17.5) < 1.2 && a.entryAngleDeg >= 3) lines.push(`${l}>${t.toFixed(0)} (${a.entryAngleDeg.toFixed(1)}°)`);
  }
  console.log(
    `after ${games} games: oil left ${((100 * total(oils[0])) / before).toFixed(0)}%, same shot hits board ${same.boardAtPins.toFixed(1)} at ${same.entryAngleDeg.toFixed(1)}°; lines: ${lines.join(' ') || 'none'}  (${ms.toFixed(1)} ms)`,
  );
}
