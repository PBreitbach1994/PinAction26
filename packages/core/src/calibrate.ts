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
  sim.dispose();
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
 * Column names the importer understands. Headers are matched ignoring case,
 * spaces and punctuation, and a unit in the header ("Launch Speed (km/h)")
 * is converted. Besides our own template (docs/calibration-template.csv)
 * it accepts the metric names Kegel Specto documents for its readings
 * (https://spectobowling.com/specto-terms). No tracker documents a file
 * export format, so check the mapping report the script prints the first
 * time you use a new tracker's file.
 */
export const COLUMN_ALIASES: Record<string, string[]> = {
  id: ['id', 'shot', 'shotid', 'shotnumber', 'shotno'],
  hand: ['hand', 'handedness'],
  ball: ['ball', 'ballid'],
  pin_to_pap: ['pintopap', 'pintopapin'],
  drill_angle: ['drillangle'],
  grit: ['grit', 'surface', 'surfacegrit'],
  pattern: ['pattern', 'oilpattern'],
  lane_surface: ['lanesurface'],
  speed_mph: ['speedmph', 'launchspeed', 'releasespeed', 'speedatfoulline', 'speed'],
  rev_rpm: ['revrpm', 'revrate', 'revs', 'rpm'],
  axis_rotation: ['axisrotation'],
  axis_tilt: ['axistilt'],
  laydown_board: ['laydownboard', 'laydownpoint', 'laydown', 'foulline', 'foullineboard'],
  arrows_board: ['arrowsboard', 'arrows', 'boardatarrows'],
  breakpoint_board: ['breakpointboard', 'breakpoint'],
  breakpoint_ft: ['breakpointft', 'breakpointdistance'],
  board_at_pins: ['boardatpins', 'entryboard'],
  entry_angle: ['entryangle', 'impactangle'],
  speed_at_pins: ['speedatpins', 'entryspeed', 'impactspeed', 'pindeckspeed'],
};

/** Values for columns a tracker doesn't record (Specto has no axis rotation or tilt). */
export type ShotDefaults = Partial<Record<'axis_rotation' | 'axis_tilt' | 'pattern' | 'ball' | 'hand' | 'lane_surface', string | number>>;

/** Splits CSV text into rows: commas, semicolons or tabs, with "quoted, fields". */
function readCsv(text: string): string[][] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
  if (!lines.length) return [];
  const delim = [',', ';', '\t'].map((d) => [d, lines[0].split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  return lines.map((line) => {
    const out: string[] = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') quoted = false;
        else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === delim) {
        out.push(cur.trim());
        cur = '';
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  });
}

const squash = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');
const KMH_TO_MPH = 0.621371;

/** Which column each field came from, for the report. */
export interface ColumnMapping {
  field: string;
  header: string;
  converted?: string;
}

/**
 * Reads shots from CSV with a header row. Fields (see COLUMN_ALIASES for the
 * names accepted): id, hand, ball, pin_to_pap, drill_angle, grit, pattern,
 * lane_surface, speed_mph, rev_rpm, axis_rotation, axis_tilt, laydown_board,
 * arrows_board, and any of breakpoint_board, breakpoint_ft, board_at_pins,
 * entry_angle, speed_at_pins. Empty cells are fine. `defaults` fill fields
 * the file doesn't have.
 */
export function parseShotsCsv(text: string, defaults: ShotDefaults = {}): MeasuredShot[] {
  return parseShotsCsvWithMapping(text, defaults).shots;
}

export function parseShotsCsvWithMapping(text: string, defaults: ShotDefaults = {}): { shots: MeasuredShot[]; mapping: ColumnMapping[] } {
  const rows = readCsv(text);
  if (!rows.length) return { shots: [], mapping: [] };
  const headers = rows[0];
  const mapping: ColumnMapping[] = [];
  const index: Record<string, { i: number; scale: number }> = {};
  for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
    // Prefer the most specific alias: try them in order against every header.
    let found = -1;
    for (const alias of aliases) {
      found = headers.findIndex((h, i) => {
        const base = squash(h.replace(/\(.*?\)|\[.*?\]/g, ''));
        return base === alias && !Object.values(index).some((x) => x.i === i);
      });
      if (found >= 0) break;
    }
    if (found < 0) continue;
    const h = headers[found];
    const kmh = /km\s*\/?\s*h|kph/i.test(h);
    index[field] = { i: found, scale: kmh ? KMH_TO_MPH : 1 };
    mapping.push({ field, header: h, ...(kmh ? { converted: 'km/h to mph' } : {}) });
  }
  const col = (row: string[], name: string): string | undefined => {
    const c = index[name];
    const v = c ? row[c.i]?.trim() : undefined;
    if (v !== undefined && v !== '') return v;
    const d = defaults[name as keyof ShotDefaults];
    return d === undefined ? undefined : String(d);
  };
  const num = (row: string[], name: string) => {
    const v = col(row, name);
    if (v === undefined) return undefined;
    const n = Number(v.replace(/[^\d.eE+-]/g, ''));
    if (!Number.isFinite(n) || !/\d/.test(v)) throw new Error(`Column ${name}: "${v}" is not a number`);
    return n * (index[name] && row[index[name].i]?.trim() ? index[name].scale : 1);
  };
  const need = (row: string[], name: string, rowNo: number) => {
    const v = num(row, name);
    if (v === undefined)
      throw new Error(
        `Row ${rowNo}: ${name} is required. The file has no such column` +
          (name.startsWith('axis')
            ? ' (Specto does not measure axis rotation or tilt): pass it as a default, e.g. --axis-rotation 45'
            : ''),
      );
    return v;
  };
  const shots = rows.slice(1).map((row, i) => {
    const rowNo = i + 2;
    const ballId = col(row, 'ball') ?? 'hybrid-benchmark';
    if (getBall(ballId).id !== ballId) throw new Error(`Row ${rowNo}: unknown ball "${ballId}"`);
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
    const hand = (col(row, 'hand') ?? 'right').toLowerCase().replace(/[^a-z]/g, '');
    const h = hand.startsWith('l') ? 'left' : hand.startsWith('r') ? 'right' : null;
    if (!h) throw new Error(`Row ${rowNo}: hand must be right or left`);
    const surface = (col(row, 'lane_surface') ?? 'synthetic').toLowerCase();
    if (surface !== 'synthetic' && surface !== 'wood') throw new Error(`Row ${rowNo}: lane_surface must be synthetic or wood`);
    return {
      id: col(row, 'id') ?? `shot ${i + 1}`,
      hand: h,
      ballId,
      layout: pin !== undefined && angle !== undefined ? { pinToPapIn: pin, drillAngleDeg: angle } : undefined,
      grit: num(row, 'grit'),
      patternId: col(row, 'pattern') ?? 'house-40',
      laneSurface: surface,
      speedMph: need(row, 'speed_mph', rowNo),
      revRpm: need(row, 'rev_rpm', rowNo),
      axisRotationDeg: need(row, 'axis_rotation', rowNo),
      axisTiltDeg: need(row, 'axis_tilt', rowNo),
      laydownBoard: need(row, 'laydown_board', rowNo),
      arrowsBoard: need(row, 'arrows_board', rowNo),
      observed,
    } satisfies MeasuredShot;
  });
  return { shots, mapping };
}
