/**
 * Keeps the game smooth on whatever device it runs on. While bowling it
 * watches how long frames take; if the game can't keep up it steps the
 * graphics down: first the rendering resolution (hardly visible), then, in
 * Automatic mode, to the Low setting (no shadows or neighbouring lanes), then
 * the resolution again. It never steps back up by itself (that would
 * flicker); a new session starts again from the top.
 */

export interface GraphicsStep {
  quality: 'high' | 'low';
  /** Multiplies the screen's pixel ratio. */
  scale: number;
}

/** From best to cheapest. */
export const STEPS: GraphicsStep[] = [
  { quality: 'high', scale: 1 },
  { quality: 'high', scale: 0.8 },
  { quality: 'low', scale: 1 },
  { quality: 'low', scale: 0.8 },
  { quality: 'low', scale: 0.65 },
];

/** Slower than this on average (about 35 frames a second) is too slow. */
export const SLOW_FRAME_MS = 28;
/** How long to watch before deciding. */
const WINDOW_MS = 2000;
/** After a change, ignore a moment (shaders compiling, things settling). */
const SETTLE_MS = 1000;

export class Governor {
  private step: number;
  private readonly lowest: number;
  private readonly highest: number;
  private sum = 0;
  private frames = 0;
  private settle = SETTLE_MS;

  /**
   * `mode`: 'auto' may use every step; 'high' or 'low' (chosen by the player)
   * keep that setting and only lower the resolution.
   */
  constructor(mode: 'auto' | 'high' | 'low') {
    this.highest = mode === 'low' ? 2 : 0;
    this.lowest = mode === 'high' ? 1 : STEPS.length - 1;
    this.step = this.highest;
  }

  get current(): GraphicsStep {
    return STEPS[this.step];
  }

  /**
   * One frame of `dt` ms, `active` when the game screen is showing (menus
   * don't count). Returns the new step when it changes, otherwise null.
   */
  frame(dt: number, active: boolean): GraphicsStep | null {
    if (!active || dt > 1000) return null; // a hidden tab or a long pause isn't slowness
    if (this.settle > 0) {
      this.settle -= dt;
      return null;
    }
    this.sum += dt;
    this.frames++;
    if (this.sum < WINDOW_MS) return null;
    const average = this.sum / this.frames;
    this.sum = 0;
    this.frames = 0;
    if (average <= SLOW_FRAME_MS || this.step >= this.lowest) return null;
    this.step++;
    this.settle = SETTLE_MS;
    return STEPS[this.step];
  }
}

/** A renderer name from WebGL that means the browser draws on the CPU (no graphics card). */
export function isSoftwareRenderer(name: string | null): boolean {
  return !!name && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}
