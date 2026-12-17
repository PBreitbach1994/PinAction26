import { afterEach, describe, expect, it } from 'vitest';
import { applyParams, currentParams, evaluate, fit, initPhysics, parseShotsCsv, simulateMeasured, type MeasuredShot } from '../src/index';

const defaults = currentParams();
afterEach(() => applyParams(defaults));

const shot = (id: string, over: Partial<MeasuredShot>): MeasuredShot => ({
  id,
  hand: 'right',
  ballId: 'storm-ion-max',
  patternId: 'house-40',
  speedMph: 17.5,
  revRpm: 360,
  axisRotationDeg: 45,
  axisTiltDeg: 14,
  laydownBoard: 14,
  arrowsBoard: 10,
  observed: {},
  ...over,
});

describe('calibration', () => {
  it('recovers known constants from shots they produced (self-test)', async () => {
    const R = await initPhysics();
    // "Truth": a lane a bit slicker and a cover a bit weaker than the defaults.
    const truth = { ...defaults, muOil: defaults.muOil * 1.3, filmScale: defaults.filmScale * 0.8, muDry: { ...defaults.muDry } };
    truth.muDry['solid-reactive'] = defaults.muDry['solid-reactive'] * 0.9;
    applyParams(truth);
    const shots = [
      shot('a', {}),
      shot('b', { speedMph: 16, revRpm: 300 }),
      shot('c', { laydownBoard: 18, arrowsBoard: 12, revRpm: 420 }),
      shot('d', { patternId: 'long-45', laydownBoard: 20, arrowsBoard: 13 }),
      shot('e', { patternId: 'short-33', laydownBoard: 10, arrowsBoard: 7, speedMph: 18.5 }),
    ].map((s) => {
      const a = simulateMeasured(R, s);
      return {
        ...s,
        observed: {
          breakpointBoard: a.breakpointBoard,
          breakpointFt: a.breakpointFt,
          boardAtPins: a.boardAtPins,
          entryAngleDeg: a.entryAngleDeg,
          impactSpeedMph: a.impactSpeedMph,
        },
      };
    });
    // Start from the defaults and fit.
    applyParams(defaults);
    const result = fit(R, shots);
    expect(result.loss).toBeLessThan(result.startLoss * 0.05);
    // The hidden constants come back (within 5%).
    expect(result.params.muOil / truth.muOil).toBeCloseTo(1, 1);
    expect(Math.abs(result.params.filmScale / truth.filmScale - 1)).toBeLessThan(0.05);
    expect(Math.abs(result.params.muDry['solid-reactive'] / truth.muDry['solid-reactive'] - 1)).toBeLessThan(0.05);
    // Every shot now lands within a board of where the "truth" put it.
    applyParams(result.params);
    for (const r of evaluate(R, shots).residuals.filter((x) => x.field === 'boardAtPins'))
      expect(Math.abs(r.simulated - r.observed)).toBeLessThan(1);
  }, 120_000);

  it('reads the CSV template format and rejects bad rows', () => {
    const csv = `# comment
id,hand,ball,pin_to_pap,drill_angle,grit,pattern,lane_surface,speed_mph,rev_rpm,axis_rotation,axis_tilt,laydown_board,arrows_board,breakpoint_board,breakpoint_ft,board_at_pins,entry_angle,speed_at_pins
s1,right,storm-ion-max,4.5,50,2000,house-40,synthetic,17.2,350,45,14,15,10,7,40,17.5,5.1,14.6
s2,left,house-plastic,,,,,wood,15,200,20,30,20,20,,,19,,`;
    const shots = parseShotsCsv(csv);
    expect(shots).toHaveLength(2);
    expect(shots[0]).toMatchObject({
      ballId: 'storm-ion-max',
      layout: { pinToPapIn: 4.5, drillAngleDeg: 50 },
      observed: { entryAngleDeg: 5.1 },
    });
    expect(shots[1]).toMatchObject({ hand: 'left', laneSurface: 'wood', layout: undefined, observed: { boardAtPins: 19 } });
    expect(() => parseShotsCsv(csv.replace('storm-ion-max', 'no-such-ball'))).toThrow(/unknown ball/);
    expect(() => parseShotsCsv(csv.replace(',17.2,', ',fast,'))).toThrow(/not a number/);
  });
});
