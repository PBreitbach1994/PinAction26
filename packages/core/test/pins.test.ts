import { describe, expect, it } from 'vitest';
import { IN, initPhysics, LaneSim, laneSurfaceDesc, PIN_COG_HEIGHT, PIN_SPOTS, pinColliderDesc, SIM_DT } from '../src/index';
import { makeSim } from './helpers';

function tiltDeg(q: { x: number; z: number }) {
  return (Math.acos(Math.min(1, 1 - 2 * (q.x * q.x + q.z * q.z))) * 180) / Math.PI;
}

describe('pins at rest', () => {
  it('a full rack stays standing with no ball (regression: pins created asleep toppled on waking)', async () => {
    const sim = await makeSim();
    sim.setPins(LaneSim.fullRack());
    let worst = 0;
    for (let i = 0; i < 240 * 6; i++) {
      sim.step();
      for (const p of sim.pinPoses()) worst = Math.max(worst, tiltDeg(p!.rotation));
    }
    expect(worst).toBeLessThan(2);
    expect(sim.result().standing).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('respots leftover pins where they stood', async () => {
    const sim = await makeSim();
    sim.setPins([
      { num: 7, x: PIN_SPOTS[6].x + 0.01, z: PIN_SPOTS[6].z },
      { num: 10, x: PIN_SPOTS[9].x, z: PIN_SPOTS[9].z },
    ]);
    for (let i = 0; i < 240; i++) sim.step();
    const r = sim.result();
    expect(r.standing).toEqual([7, 10]);
    expect(r.placements[0].x).toBeCloseTo(PIN_SPOTS[6].x + 0.01, 3);
  });
});

describe('pin shape', () => {
  /** Stands one pin on a flat floor, tipped over by `deg`, and reports its final tilt. */
  async function settleTipped(deg: number) {
    const R = await initPhysics();
    const world = new R.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = SIM_DT;
    world.numSolverIterations = 8;
    world.createCollider(laneSurfaceDesc(R, 2));
    const half = (deg * Math.PI) / 360;
    const body = world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(0, 0.003, 0)
        .setRotation({ x: Math.sin(half), y: 0, z: 0, w: Math.cos(half) })
        .setCcdEnabled(true),
    );
    world.createCollider(pinColliderDesc(R), body);
    for (let i = 0; i < 240 * 6; i++) world.step();
    return tiltDeg(body.rotation());
  }

  // Measured behaviour: up to ~7 degrees the pin stays up (it may still be
  // rocking after 6 s), from 9 degrees it falls. The geometric balance point
  // is ~8.6-9.9 degrees depending on direction.
  it('a pin tipped a little stays standing', async () => {
    // The game counts a pin as standing while it leans less than ~30 degrees;
    // these should end far below that.
    for (const deg of [2, 4, 6]) expect(await settleTipped(deg)).toBeLessThan(8);
  });

  it('a pin tipped past its balance point falls', async () => {
    // Balance point: atan(base radius / centre of gravity height) ~ 9.9 degrees.
    expect((Math.atan(1 / (PIN_COG_HEIGHT / IN)) * 180) / Math.PI).toBeGreaterThan(9);
    for (const deg of [9, 11, 20]) expect(await settleTipped(deg)).toBeGreaterThan(60);
  });
});
