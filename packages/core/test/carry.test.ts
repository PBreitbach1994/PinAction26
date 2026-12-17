import { beforeAll, describe, expect, it } from 'vitest';
import { createOilGrid, getOilPattern, initPhysics, LaneSim, type Rapier } from '../src';
import { usbcCarry } from '../src/usbcCarry';

let R: Rapier;
beforeAll(async () => {
  R = await initPhysics();
});

/**
 * Our pins against USBC's Bowlscore ramp data (see src/usbcCarry.ts): a
 * ball reaching the pins at 14 mph (rolling, ~550 rpm) at 23 offsets from
 * the head pin's centre, at each entry angle. Pin action is chaotic, so 23
 * single shots per angle are noisy (about +/-10 points); the bounds allow
 * for that while catching a real change in carry.
 */
describe('pin carry matches USBC ramp data', () => {
  it('strike rate by entry angle, the pocket sweet spot, and light hits', { timeout: 180_000 }, () => {
    const r = usbcCarry(
      R,
      (board, angle) => {
        const sim = new LaneSim(R, createOilGrid(getOilPattern('house-40')));
        const out = sim.simulatePinHit({ board, entryAngleDeg: angle, speedMph: 14 });
        sim.dispose();
        return out.standing;
      },
      [0, 2, 4, 6, 8, 10],
    );
    for (const a of r.byAngle)
      expect(Math.abs(a.oursPct - a.usbcPct), `${a.angle}°: ours ${a.oursPct}% vs USBC ${a.usbcPct}%`).toBeLessThan(15);
    const rmse = Math.sqrt(r.byAngle.reduce((s, a) => s + (a.oursPct - a.usbcPct) ** 2, 0) / r.byAngle.length);
    expect(rmse).toBeLessThan(9);

    // USBC: 90%+ strikes for offsets ~2.0-2.75 in at 2°, 2.0-3.0 in at 4°, 1.5-3.0 in at 6°.
    const zone: Record<number, [number, number]> = { 2: [2.0, 2.75], 4: [2.0, 3.0], 6: [1.5, 3.0] };
    const sweet = r.byAngle.flatMap((a) =>
      zone[a.angle] ? a.cells.filter((c) => c.offset >= zone[a.angle][0] && c.offset <= zone[a.angle][1]) : [],
    );
    expect(sweet.filter((c) => c.strike).length / sweet.length).toBeGreaterThanOrEqual(0.85);

    // Light hits (4-5.5 in) mostly leave pins; USBC's graphs show 10-pin leaves taking over past ~3.5 in.
    const light = r.byAngle.filter((a) => [2, 4, 6].includes(a.angle)).flatMap((a) => a.cells.filter((c) => c.offset >= 4));
    expect(light.filter((c) => c.strike).length / light.length).toBeLessThan(0.3);

    // More angle carries better, up to about 6-7 degrees.
    const pct = (deg: number) => r.byAngle.find((a) => a.angle === deg)!.oursPct;
    expect(pct(6)).toBeGreaterThan(pct(0));
  });
});
