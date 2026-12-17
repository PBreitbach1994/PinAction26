/**
 * Scores pin-deck contact constants against USBC's ramp data.
 *   npx tsx scripts/tuneCarry.ts pinFriction pinRestitution ballRestitution
 * Prints one JSON line: the strike % per angle (ours vs USBC), how many of
 * USBC's 90%+ "sweet spot" cells strike, how many light hits (4-5.5 in)
 * strike, and the loss (lower is better).
 */
import { createOilGrid, getOilPattern, initPhysics, LaneSim, PIN_CONTACT } from '../src';
import { usbcCarry } from '../src/usbcCarry';

const [f, pr, br] = process.argv.slice(2).map(Number);
if ([f, pr, br].every(Number.isFinite)) Object.assign(PIN_CONTACT, { pinFriction: f, pinRestitution: pr, ballRestitution: br });
const R = await initPhysics();
const r = usbcCarry(R, (board, angle) => {
  const sim = new LaneSim(R, createOilGrid(getOilPattern('house-40')));
  const out = sim.simulatePinHit({ board, entryAngleDeg: angle, speedMph: Number(process.env.SPEED ?? 14) });
  sim.dispose();
  return out.standing;
});
// USBC's graphs: 90%+ strikes at these offsets (2°: 2.0-2.75, 4°: 2.0-3.0, 6°: 1.5-3.0 in).
const SWEET: Record<number, [number, number]> = { 2: [2.0, 2.75], 4: [2.0, 3.0], 6: [1.5, 3.0] };
let sweet = 0;
let sweetN = 0;
let light = 0;
let lightN = 0;
let sq = 0;
for (const a of r.byAngle) {
  sq += (a.oursPct - a.usbcPct) ** 2;
  const z = SWEET[a.angle];
  for (const c of a.cells) {
    if (z && c.offset >= z[0] && c.offset <= z[1]) {
      sweetN++;
      if (c.strike) sweet++;
    }
    if ([2, 4, 6].includes(a.angle) && c.offset >= 4 && c.offset <= 5.5) {
      lightN++;
      if (c.strike) light++;
    }
  }
}
const rmse = Math.sqrt(sq / r.byAngle.length);
// Per-angle shape, plus the sweet spot should strike (~95%) and light hits rarely (USBC: mostly 10-pin leaves).
const loss = rmse + 40 * Math.max(0, 0.9 - sweet / sweetN) + 30 * Math.max(0, light / lightN - 0.15);
console.log(
  JSON.stringify({
    params: { ...PIN_CONTACT },
    rmse: +rmse.toFixed(1),
    sweet: `${sweet}/${sweetN}`,
    light: `${light}/${lightN}`,
    loss: +loss.toFixed(2),
    ours: r.byAngle.map((a) => Math.round(a.oursPct)),
  }),
);
