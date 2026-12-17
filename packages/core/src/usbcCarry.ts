import { BOARD_WIDTH } from './lane';
import { IN } from './units';
import type { Rapier } from './sim';

/**
 * USBC's measured pin carry, to check ours against.
 *
 * Source: USBC 2020 String Pinsetter Research Report (Bowlscore ramp,
 * free-fall pinsetter), strike percentage at each entry angle averaged over
 * 23 offsets from 0 to 5.5 in (0.25 in steps) from the head pin's centre
 * towards the pocket. The ramp ball reached the pins at about 14 mph and
 * 550 rpm. https://images.bowl.com/bowl/media/legacy/internap/bowl/equipandspecs/pdfs/2020_StringPinsetterResearchReport.pdf
 *
 * USBC Pin Carry Study (Bowl Expo 2009) graphs for 2, 4 and 6 degrees:
 * strikes 90%+ for offsets of about 2.0-2.75 in (2°), 2.0-3.0 in (4°) and
 * 1.5-3.0 in (6°), peaking at 96-100%; read off the published graphs, so
 * approximate.
 */
export const USBC_STRIKE_PCT_BY_ANGLE: Record<number, number> = {
  0: 36.3,
  1: 39.1,
  2: 41.4,
  3: 48.4,
  4: 53.3,
  5: 57.2,
  6: 58.8,
  7: 60.2,
  8: 58.8,
  9: 51.1,
  10: 39.3,
};

export const USBC_OFFSETS_IN = Array.from({ length: 23 }, (_, i) => i * 0.25);

/** Board (hand-relative) for an offset from the head pin's centre towards the pocket. */
export function offsetToBoard(offsetIn: number): number {
  return 20 - (offsetIn * IN) / BOARD_WIDTH;
}

/**
 * Runs USBC's grid through our pins. `hit(board, angle)` returns the pins
 * left standing for a rolling ball at 14 mph (see LaneSim.simulatePinHit).
 */
export function usbcCarry(
  _R: Rapier,
  hit: (board: number, angleDeg: number) => number[],
  angles = Object.keys(USBC_STRIKE_PCT_BY_ANGLE).map(Number),
) {
  const byAngle = angles.map((angle) => {
    const cells = USBC_OFFSETS_IN.map((offset) => {
      const standing = hit(offsetToBoard(offset), angle);
      return { offset, standing, strike: standing.length === 0 };
    });
    return {
      angle,
      cells,
      oursPct: (100 * cells.filter((c) => c.strike).length) / cells.length,
      usbcPct: USBC_STRIKE_PCT_BY_ANGLE[angle],
    };
  });
  return { byAngle };
}
