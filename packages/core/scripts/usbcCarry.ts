/**
 * Pin carry against USBC's Bowlscore ramp data (USBC 2020 String Pinsetter
 * Research Report; USBC Pin Carry Study, Bowl Expo 2009). The ramp threw the
 * ball so it reached the pins at about 14 mph and 550 rpm (a rolling ball at
 * 14 mph turns at ~550 rpm), at "offsets" of 0 to 5.5 in from the head pin's
 * centre in 0.25 in steps, at each entry angle.
 *   npx tsx scripts/usbcCarry.ts
 */
import { createOilGrid, getOilPattern, initPhysics, LaneSim } from '../src';
import { usbcCarry } from '../src/usbcCarry';

const R = await initPhysics();
const r = usbcCarry(R, (board, angle) => {
  const sim = new LaneSim(R, createOilGrid(getOilPattern('house-40')));
  const out = sim.simulatePinHit({ board, entryAngleDeg: angle, speedMph: 14 });
  sim.dispose();
  return out.standing;
});
for (const row of r.byAngle) {
  console.log(
    `${String(row.angle).padStart(2)}°  ours ${row.oursPct.toFixed(1).padStart(5)}%  USBC ${row.usbcPct.toFixed(1).padStart(5)}%  ` +
      row.cells.map((c) => (c.strike ? 'X' : c.standing.length === 1 ? String(c.standing[0]).slice(-1) : '.')).join(''),
  );
}
console.log('offsets 0.00 .. 5.50 in (X strike, digit = single pin left, . other)');
