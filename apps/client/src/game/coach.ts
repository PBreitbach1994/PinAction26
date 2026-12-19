import {
  findPocketLine,
  getOilPattern,
  LaneSim,
  type LaneSurface,
  type LaneTopography,
  type LineSolution,
  type OilGrid,
  type Rapier,
  type ThrowParams,
  testDrive,
  type TestDriveBall,
  type TestDriveResult,
} from '@pinaction/core';

/**
 * "Find my line": the search runs dozens of simulated throws, which can
 * take a second on a slow phone. It runs in a Web Worker so the game keeps
 * drawing; if workers aren't available it falls back to the main thread.
 */

/** Everything the search needs, as plain data a worker can receive. */
export interface CoachRequest {
  id: number;
  patternId: string;
  /** The current (worn) oil, foot by foot. */
  oil: Float32Array[];
  topography: LaneTopography;
  surface: LaneSurface;
  throw: ThrowParams;
  /** Board at the pins to aim for (default: the strike pocket; a spare: the key pin). */
  pocket?: number;
}
export interface CoachReply {
  id: number;
  line:
    | (Pick<LineSolution, 'targetBoard'> & {
        analysis: Pick<LineSolution['analysis'], 'breakpointBoard' | 'breakpointFt' | 'entryAngleDeg'>;
      })
    | null;
  error?: string;
}

export function coachRequest(id: number, oil: OilGrid, topography: LaneTopography, surface: LaneSurface, t: ThrowParams): CoachRequest {
  return { id, patternId: oil.def.id, oil: oil.units.map((r) => new Float32Array(r)), topography, surface, throw: t };
}

/** The pro shop's test drive, run in the same worker. */
export interface TestDriveRequest {
  kind: 'testDrive';
  id: number;
  patternId: string;
  throw: ThrowParams;
  balls: TestDriveBall[];
}
export interface TestDriveReply {
  id: number;
  results: TestDriveResult[] | null;
  error?: string;
}

/** Runs the search on its own simulation (never the real lane's). */
export function solve(R: Rapier, req: CoachRequest): CoachReply {
  const probe = new LaneSim(R, { def: getOilPattern(req.patternId), units: req.oil });
  try {
    probe.setTopography(req.topography);
    probe.setLaneSurface(req.surface);
    const line = findPocketLine(probe, req.throw, req.pocket);
    return {
      id: req.id,
      line: line && {
        targetBoard: line.targetBoard,
        analysis: {
          breakpointBoard: line.analysis.breakpointBoard,
          breakpointFt: line.analysis.breakpointFt,
          entryAngleDeg: line.analysis.entryAngleDeg,
        },
      },
    };
  } finally {
    probe.dispose();
  }
}

/** Sends searches to a worker, started on first use. */
export class Coach {
  private worker: Worker | null = null;
  private broken = typeof Worker === 'undefined';
  private next = 1;
  private waiting = new Map<number, (r: CoachReply) => void>();

  constructor(private R: Rapier) {}

  /** Compares balls (see core testDrive). */
  testDrive(req: Omit<TestDriveRequest, 'id' | 'kind'>): Promise<TestDriveReply> {
    const full: TestDriveRequest = { ...req, kind: 'testDrive', id: this.next++ };
    const w = this.ensureWorker();
    if (!w) return new Promise((resolve) => setTimeout(() => resolve({ id: full.id, results: testDrive(this.R, full) }), 30));
    return new Promise((resolve) => {
      this.waiting.set(full.id, resolve as unknown as (r: CoachReply) => void);
      w.postMessage(full);
    });
  }

  find(req: Omit<CoachRequest, 'id'>): Promise<CoachReply> {
    const full = { ...req, id: this.next++ };
    const w = this.ensureWorker();
    if (!w) return this.onMainThread(full);
    return new Promise((resolve) => {
      this.waiting.set(full.id, resolve);
      w.postMessage(full);
    });
  }

  private ensureWorker(): Worker | null {
    if (this.broken) return null;
    if (this.worker) return this.worker;
    try {
      const w = new Worker(new URL('./coach.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<CoachReply>) => {
        const done = this.waiting.get(e.data.id);
        this.waiting.delete(e.data.id);
        done?.(e.data);
      };
      // A worker that fails to load: finish what's waiting on the main thread and stop using workers.
      w.onerror = (e) => {
        e.preventDefault();
        this.broken = true;
        this.worker?.terminate();
        this.worker = null;
        const pending = [...this.waiting.values()];
        this.waiting.clear();
        for (const done of pending) done({ id: 0, line: null, error: 'retry' });
      };
      this.worker = w;
      return w;
    } catch {
      this.broken = true;
      return null;
    }
  }

  private onMainThread(req: CoachRequest): Promise<CoachReply> {
    // Let the "thinking" state paint before blocking.
    return new Promise((resolve) => setTimeout(() => resolve(solve(this.R, req)), 30));
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
  }
}
