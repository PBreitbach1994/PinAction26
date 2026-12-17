import { describe, expect, it } from 'vitest';
import { BALL_RADIUS, handBoardToX, releaseState, type ThrowParams } from '../src/throw';
import { boardToX, xToBoard } from '../src/lane';
import { MPH, RPM } from '../src/units';

const base: ThrowParams = {
  hand: 'right',
  ballId: 'hybrid-benchmark',
  laydownBoard: 20,
  targetBoard: 20,
  speedMph: 17,
  revRpm: 300,
  axisRotationDeg: 0,
  axisTiltDeg: 0,
  launchErrorDeg: 0,
};

/** Velocity of the ball's surface where it touches the lane: v + w x (0,-R,0). */
function contactSlip(t: ThrowParams) {
  const s = releaseState(t);
  return {
    x: s.linvel.x + BALL_RADIUS * s.angvel.z,
    z: s.linvel.z - BALL_RADIUS * s.angvel.x,
  };
}

describe('board coordinates', () => {
  it('board 20 is the centre and boards count from the right', () => {
    expect(boardToX(20)).toBeCloseTo(0, 9);
    expect(boardToX(1)).toBeGreaterThan(0);
    expect(boardToX(39)).toBeLessThan(0);
    expect(xToBoard(boardToX(7.3))).toBeCloseTo(7.3, 9);
  });

  it('mirrors boards for left-handers', () => {
    expect(handBoardToX(10, 'left')).toBeCloseTo(-handBoardToX(10, 'right'), 9);
  });
});

describe('release state', () => {
  it('throws straight down the lane at the requested speed', () => {
    const s = releaseState(base);
    expect(s.linvel.x).toBeCloseTo(0, 9);
    expect(-s.linvel.z).toBeCloseTo(17 * MPH, 9);
  });

  it('forward roll spin reduces contact slip (not backspin)', () => {
    const t = { ...base, revRpm: 0 };
    const noSpin = Math.abs(contactSlip(t).z);
    const withSpin = Math.abs(contactSlip({ ...base, revRpm: 300 }).z);
    expect(withSpin).toBeLessThan(noSpin);
    // Exactly rolling: rev rate equal to v / R gives zero slip.
    const rolling = (17 * MPH) / BALL_RADIUS / RPM;
    expect(Math.abs(contactSlip({ ...base, revRpm: rolling }).z)).toBeLessThan(1e-9);
  });

  it('side rotation makes a right-hander hook left and a left-hander hook right', () => {
    // Friction opposes slip, so slip to the right (+x) means a hook to the left.
    const right = contactSlip({ ...base, axisRotationDeg: 60 });
    const left = contactSlip({ ...base, hand: 'left', axisRotationDeg: 60 });
    expect(right.x).toBeGreaterThan(0);
    expect(left.x).toBeLessThan(0);
  });

  it('axis tilt removes revs from the track (spinner)', () => {
    const flat = Math.abs(contactSlip({ ...base, revRpm: 600 }).z);
    const tilted = Math.abs(contactSlip({ ...base, revRpm: 600, axisTiltDeg: 60 }).z);
    // More tilt = fewer effective revs = more slip remaining.
    expect(tilted).toBeGreaterThan(flat);
  });

  it('a release error pushes a right-hander outward (to the right)', () => {
    expect(releaseState({ ...base, launchErrorDeg: 2 }).linvel.x).toBeGreaterThan(0);
    expect(releaseState({ ...base, hand: 'left', launchErrorDeg: 2 }).linvel.x).toBeLessThan(0);
  });
});

describe('mirror symmetry of the release', () => {
  it("a left-hander's spin is the mirror image of a right-hander's (spin is a pseudovector: w' = -M w)", () => {
    const t = { ...base, axisRotationDeg: 45, axisTiltDeg: 14 };
    const r = releaseState(t).angvel;
    const l = releaseState({ ...t, hand: 'left' }).angvel;
    // M = mirror in x: (x, y, z) -> (-x, y, z); -M w = (x, -y, -z)
    expect(l.x).toBeCloseTo(r.x, 12);
    expect(l.y).toBeCloseTo(-r.y, 12);
    expect(l.z).toBeCloseTo(-r.z, 12);
  });

  it("tilt raises a right-hander's PAP (the right end of the axis)", () => {
    const w = releaseState({ ...base, axisRotationDeg: 0, axisTiltDeg: 20 }).angvel;
    // The PAP is the end opposite the spin vector for a right-hander: (-w) has +y.
    expect(-w.y).toBeGreaterThan(0);
  });
});
