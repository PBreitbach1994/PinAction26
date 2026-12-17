import type { Layout } from './balls';
import { getBall } from './balls';
import { CONTACT, COVER_PHYSICS, LANE_SURFACES, type LaneSurfaceId } from './contact';
import { createOilGrid, getOilPattern } from './oil';
import { LaneSim, type Rapier, type ShotAnalysis } from './sim';
import type { Hand } from './bowler';

/**
 * Calibration: fit the model's physical constants to measured shots.
 *
 * A ball-tracking system (Kegel Specto and similar) records, for each real
 * shot: speed, rev rate, axis rotation and tilt, the board at the foul line
 * and at the arrows, the breakpoint, the board at the pins and the entry
 * angle. Give it the ball, its layout and surface, and the oil pattern, and
 * the fitter adjusts the constants below until the simulated shots land where
 * the real ones did.
 */

export interface MeasuredShot {
  /** Label for the report. */
  id: string;
  hand: Hand;
  ballId: string;
  layout?: Layout;
  grit?: number;
  patternId: string;
  laneSurface?: LaneSurfaceId;
  speedMph: number;
  revRpm: number;
  axisRotationDeg: number;
  axisTiltDeg: number;
  laydownBoard: number;
  /** Board at the arrows (sets the launch line). */
  arrowsBoard: number;
  /** What the tracker measured (any subset). */
  observed: Partial<Pick<ShotAnalysis, 'breakpointBoard' | 'breakpointFt' | 'boardAtPins' | 'entryAngleDeg' | 'impactSpeedMph'>>;
}

/** Typical tracker precision, used to weight each kind of error. */
const SCALE: Record<keyof MeasuredShot['observed'], number> = {
  breakpointBoard: 1, // boards
  breakpointFt: 3, // feet
  boardAtPins: 1, // boards
  entryAngleDeg: 0.5, // degrees
  impactSpeedMph: 0.5, // mph
};

/** The constants the fitter may change. */
export interface Params {
  muOil: number;
  filmScale: number;
  rollingResistance: number;
  /** Dry friction per coverstock. */
  muDry: Record<string, number>;
}

export function currentParams(): Params {
  return {
    muOil: CONTACT.muOil,
    filmScale: CONTACT.filmScale,
    rollingResistance: CONTACT.rollingResistance,
    muDry: Object.fromEntries(Object.entries(COVER_PHYSICS).map(([k, v]) => [k, v.muDry])),
  };
}

export function applyParams(p: Params) {
  CONTACT.muOil = p.muOil;
  CONTACT.filmScale = p.filmScale;
  CONTACT.rollingResistance = p.rollingResistance;
  for (const [k, v] of Object.entries(p.muDry)) COVER_PHYSICS[k as keyof typeof COVER_PHYSICS].muDry = v;
}

/** Simulates one measured shot with the current constants. */
export function simulateMeasured(R: Rapier, s: MeasuredShot): ShotAnalysis {
  const sim = new LaneSim(R, createOilGrid(getOilPattern(s.patternId)));
  sim.setLaneSurface(LANE_SURFACES[s.laneSurface ?? 'synthetic']);
  const a = sim.simulateToPins({
    hand: s.hand,
    ballId: s.ballId,
    laydownBoard: s.laydownBoard,
    targetBoard: s.arrowsBoard,
    speedMph: s.speedMph,
    revRpm: s.revRpm,
    axisRotationDeg: s.axisRotationDeg,
    axisTiltDeg: s.axisTiltDeg,
    launchErrorDeg: 0,
    equipment: s.layout || s.grit ? { layout: s.layout, grit: s.grit } : undefined,
  });
  sim.world.free();
  return a;
}

export interface Residual {
  id: string;
  field: keyof MeasuredShot['observed'];
  observed: number;
  simulated: number;
}

/** Weighted squared error over all shots, and each residual. */
export function evaluate(R: Rapier, shots: MeasuredShot[]): { loss: number; residuals: Residual[] } {
  let loss = 0;
  const residuals: Residual[] = [];
  for (const s of shots) {
    const a = simulateMeasured(R, s);
    for (const [k, obs] of Object.entries(s.observed) as [keyof MeasuredShot['observed'], number][]) {
      if (obs == null || !Number.isFinite(obs)) continue;
      const sim = a[k] as number;
      residuals.push({ id: s.id, field: k, observed: obs, simulated: sim });
      loss += ((sim - obs) / SCALE[k]) ** 2;
    }
  }
  return { loss, residuals };
}

/** Bounds keep the fit physically sensible. */
const BOUNDS = {
  muOil: [0.004, 0.04],
  filmScale: [0.05, 0.6],
  rollingResistance: [0.001, 0.02],
  muDry: [0.05, 0.4],
} as const;

/**
 * Fits the constants by coordinate descent with shrinking steps: try each
 * constant a little up and down, keep whatever lowers the error. Simple and
 * robust for a handful of constants; each evaluation re-simulates every shot.
 * Only the coverstocks that appear in the shots are fitted.
 */
export function fit(R: Rapier, shots: MeasuredShot[], opts: { iterations?: number; onStep?: (loss: number, p: Params) => void } = {}) {
  const covers = [...new Set(shots.map((s) => getBall(s.ballId).coverstock))];
  let best = currentParams();
  applyParams(best);
  let bestLoss = evaluate(R, shots).loss;
  const start = bestLoss;
  let step = 0.25; // relative step
  const keys: { get: (p: Params) => number; set: (p: Params, v: number) => void; bounds: readonly [number, number] }[] = [
    { get: (p) => p.muOil, set: (p, v) => (p.muOil = v), bounds: BOUNDS.muOil },
    { get: (p) => p.filmScale, set: (p, v) => (p.filmScale = v), bounds: BOUNDS.filmScale },
    { get: (p) => p.rollingResistance, set: (p, v) => (p.rollingResistance = v), bounds: BOUNDS.rollingResistance },
    ...covers.map((c) => ({ get: (p: Params) => p.muDry[c], set: (p: Params, v: number) => (p.muDry[c] = v), bounds: BOUNDS.muDry })),
  ];
  for (let it = 0; it < (opts.iterations ?? 80); it++) {
    let improved = false;
    for (const k of keys) {
      for (const dir of [1, -1]) {
        const trial: Params = { ...best, muDry: { ...best.muDry } };
        const v = Math.min(k.bounds[1], Math.max(k.bounds[0], k.get(best) * (1 + dir * step)));
        if (v === k.get(best)) continue;
        k.set(trial, v);
        applyParams(trial);
        const l = evaluate(R, shots).loss;
        if (l < bestLoss) {
          best = trial;
          bestLoss = l;
          improved = true;
          break;
        }
      }
    }
    opts.onStep?.(bestLoss, best);
    if (!improved) step /= 2;
    if (step < 0.01) break;
  }
  applyParams(best);
  return { params: best, startLoss: start, loss: bestLoss };
}

/**
 * Reads shots from CSV with a header row. Columns: id, hand, ball, pin_to_pap,
 * drill_angle, grit, pattern, lane_surface, speed_mph, rev_rpm,
 * axis_rotation, axis_tilt, laydown_board, arrows_board, and any of
 * breakpoint_board, breakpoint_ft, board_at_pins, entry_angle, speed_at_pins.
 * Empty cells are fine.
 */
export function parseShotsCsv(text: string): MeasuredShot[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const col = (row: string[], name: string) => {
    const i = header.indexOf(name);
    const v = i >= 0 ? row[i]?.trim() : '';
    return v === '' || v === undefined ? undefined : v;
  };
  const num = (row: string[], name: string) => {
    const v = col(row, name);
    if (v === undefined) return undefined;
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`Column ${name}: "${v}" is not a number`);
    return n;
  };
  const need = (row: string[], name: string) => {
    const v = num(row, name);
    if (v === undefined) throw new Error(`Column ${name} is required`);
    return v;
  };
  return lines.slice(1).map((line, i) => {
    const row = line.split(',');
    const ballId = col(row, 'ball') ?? 'hybrid-benchmark';
    if (getBall(ballId).id !== ballId) throw new Error(`Row ${i + 2}: unknown ball "${ballId}"`);
    const pin = num(row, 'pin_to_pap');
    const angle = num(row, 'drill_angle');
    const observed: MeasuredShot['observed'] = {};
    const o = (field: keyof MeasuredShot['observed'], column: string) => {
      const v = num(row, column);
      if (v !== undefined) observed[field] = v;
    };
    o('breakpointBoard', 'breakpoint_board');
    o('breakpointFt', 'breakpoint_ft');
    o('boardAtPins', 'board_at_pins');
    o('entryAngleDeg', 'entry_angle');
    o('impactSpeedMph', 'speed_at_pins');
    const hand = (col(row, 'hand') ?? 'right').toLowerCase();
    if (hand !== 'right' && hand !== 'left') throw new Error(`Row ${i + 2}: hand must be right or left`);
    const surface = (col(row, 'lane_surface') ?? 'synthetic').toLowerCase();
    if (surface !== 'synthetic' && surface !== 'wood') throw new Error(`Row ${i + 2}: lane_surface must be synthetic or wood`);
    return {
      id: col(row, 'id') ?? `shot ${i + 1}`,
      hand,
      ballId,
      layout: pin !== undefined && angle !== undefined ? { pinToPapIn: pin, drillAngleDeg: angle } : undefined,
      grit: num(row, 'grit'),
      patternId: col(row, 'pattern') ?? 'house-40',
      laneSurface: surface,
      speedMph: need(row, 'speed_mph'),
      revRpm: need(row, 'rev_rpm'),
      axisRotationDeg: need(row, 'axis_rotation'),
      axisTiltDeg: need(row, 'axis_tilt'),
      laydownBoard: need(row, 'laydown_board'),
      arrowsBoard: need(row, 'arrows_board'),
      observed,
    };
  });
}
