import { createOilGrid, getOilPattern, initPhysics, LaneSim, type ThrowParams } from '../src/index';

export const TWEENER: ThrowParams = {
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

export const STRAIGHT_PLASTIC: ThrowParams = {
  ...TWEENER,
  ballId: 'house-plastic',
  laydownBoard: 20,
  targetBoard: 20,
  revRpm: 150,
  axisRotationDeg: 0,
  axisTiltDeg: 30,
};

export async function makeSim(pattern = 'house-40') {
  const R = await initPhysics();
  return new LaneSim(R, createOilGrid(getOilPattern(pattern)));
}
