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

describe('reading tracker files', () => {
  it("understands Specto's metric names, km/h, semicolons and quotes, and reports the mapping", async () => {
    // Column names as Kegel Specto labels its readings (https://spectobowling.com/specto-terms).
    // Specto doesn't publish an export format; this is the vocabulary, not a real export.
    const csv = [
      'Shot;Hand;Ball;Launch Speed (km/h);Rev Rate;Laydown Point;Arrows;Breakpoint Board;Breakpoint Distance;Entry Board;Impact Angle;Entry Speed (km/h)',
      '"1, practice";Right;storm-ion-max;28.2;340;15;10;7;41;17.5;5.2;23.5',
    ].join('\n');
    const { parseShotsCsvWithMapping } = await import('../src/calibrate');
    const { shots, mapping } = parseShotsCsvWithMapping(csv, { axis_rotation: 45, axis_tilt: 14 });
    expect(shots).toHaveLength(1);
    const s = shots[0];
    expect(s.id).toBe('1, practice');
    expect(s.speedMph).toBeCloseTo(28.2 * 0.621371, 6);
    expect(s).toMatchObject({
      hand: 'right',
      ballId: 'storm-ion-max',
      revRpm: 340,
      laydownBoard: 15,
      arrowsBoard: 10,
      axisRotationDeg: 45,
      axisTiltDeg: 14,
    });
    expect(s.observed).toMatchObject({ breakpointBoard: 7, breakpointFt: 41, boardAtPins: 17.5, entryAngleDeg: 5.2 });
    expect(s.observed.impactSpeedMph).toBeCloseTo(23.5 * 0.621371, 6);
    expect(mapping.find((m) => m.field === 'speed_mph')).toEqual({
      field: 'speed_mph',
      header: 'Launch Speed (km/h)',
      converted: 'km/h to mph',
    });
    expect(mapping.find((m) => m.field === 'entry_angle')?.header).toBe('Impact Angle');
  });

  it('says what is missing (Specto has no axis rotation or tilt) instead of guessing', () => {
    const csv = 'Launch Speed,Rev Rate,Laydown Point,Arrows\n17,350,15,10';
    expect(() => parseShotsCsv(csv)).toThrow(/axis_rotation is required.*Specto does not measure/);
    expect(parseShotsCsv(csv, { axis_rotation: 40, axis_tilt: 12 })[0]).toMatchObject({
      speedMph: 17,
      axisRotationDeg: 40,
      axisTiltDeg: 12,
    });
    expect(() => parseShotsCsv('Launch Speed,Rev Rate,Laydown Point,Arrows,Axis Rotation,Axis Tilt\nfast,350,15,10,45,14')).toThrow(
      /not a number/,
    );
  });
});
