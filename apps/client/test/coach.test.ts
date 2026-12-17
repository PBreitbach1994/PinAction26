import { beforeAll, describe, expect, it } from 'vitest';
import {
  createOilGrid,
  findPocketLine,
  getOilPattern,
  initPhysics,
  LaneSim,
  LANE_SURFACES,
  topographyForLane,
  type Rapier,
  type ThrowParams,
} from '@pinaction/core';
import { coachRequest, solve } from '../src/game/coach';

let R: Rapier;
beforeAll(async () => {
  R = await initPhysics();
});

describe('coach', () => {
  it('a request is plain data a worker can receive, and gives the same line as searching the lane directly', () => {
    const oil = createOilGrid(getOilPattern('house-40'));
    // Wear the oil a bit so the copy must carry the live values, not the pattern.
    oil.units[10][5] = 0;
    const topo = topographyForLane(7);
    const surface = LANE_SURFACES.synthetic;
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
    const req = structuredClone(coachRequest(1, oil, topo, surface, t));
    const reply = solve(R, req);

    const direct = new LaneSim(R, oil);
    direct.setTopography(topo);
    direct.setLaneSurface(surface);
    const expected = findPocketLine(direct, t);
    direct.world.free();
    expect(reply.line?.targetBoard).toBe(expected?.targetBoard);
    expect(reply.line?.analysis.entryAngleDeg).toBe(expected?.analysis.entryAngleDeg);
  });
});
