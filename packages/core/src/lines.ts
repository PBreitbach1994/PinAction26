import type { LaneSim, ShotAnalysis } from './sim';
import type { ThrowParams } from './throw';

/** The ideal strike pocket: between the 1 and 3 pins for a right-hander (1-2 for a lefty). */
export const POCKET_BOARD = 17.5;

export interface LineSolution {
  targetBoard: number;
  analysis: ShotAnalysis;
}

/**
 * Finds the target board (at the arrows) that sends a throw into the pocket,
 * keeping everything else about the throw fixed. Moving the target right
 * moves the ball right at the pins, so a bisection search works.
 *
 * Returns null if no target in range reaches the pocket (for example the
 * ball can't hook enough from this laydown).
 */
export function findPocketLine(sim: LaneSim, base: ThrowParams, pocket = POCKET_BOARD): LineSolution | null {
  // Missing the lane counts as an extreme: gutter on the hand side (board < 1)
  // sorts as "too far right", on the far side as "too far left".
  const boardAt = (target: number) => {
    const a = sim.simulateToPins({ ...base, targetBoard: target });
    if (a.gutter) return { a, board: a.boardAtPins < 20 ? -10 : 50 };
    return { a, board: a.boardAtPins };
  };
  let lo = Math.max(1, base.laydownBoard - 15); // aims far right: ball ends right (low board)
  let hi = Math.min(39, base.laydownBoard + 12);
  let fLo = boardAt(lo);
  const fHi = boardAt(hi);
  if (fLo.board > pocket || fHi.board < pocket) return null;
  let best: LineSolution | null = null;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    const f = boardAt(mid);
    if (!best || Math.abs(f.board - pocket) < Math.abs(best.analysis.boardAtPins - pocket)) {
      if (!f.a.gutter) best = { targetBoard: mid, analysis: f.a };
    }
    if (f.board < pocket) {
      lo = mid;
      fLo = f;
    } else hi = mid;
    if (Math.abs(f.board - pocket) < 0.1) break;
  }
  return best && Math.abs(best.analysis.boardAtPins - pocket) < 0.5 ? best : null;
}
