import { FT, IN } from './units';
import { dsin } from './dmath';

/**
 * Lane geometry, from USBC specifications.
 *
 * Coordinate system (matches three.js):
 *  - x: across the lane. Negative is the bowler's left, positive is the right.
 *  - y: up. The lane surface is y = 0.
 *  - z: along the lane. The foul line is z = 0 and the pins are at negative z.
 *
 * Boards are numbered 1..39 from the RIGHT edge (how a right-hander counts them).
 * Board 20 is the centre of the lane. Left-handers count from the left; the UI
 * converts with `mirrorBoard`.
 */
export const BOARDS = 39;
export const LANE_WIDTH = 41.5 * IN;
export const BOARD_WIDTH = LANE_WIDTH / BOARDS;
export const HALF_WIDTH = LANE_WIDTH / 2;

export const FOUL_TO_HEADPIN = 60 * FT;
export const HEADPIN_Z = -FOUL_TO_HEADPIN;
/** Where the wooden/synthetic lane bed ends and the pin deck begins. */
export const PIN_DECK_START_Z = HEADPIN_Z + 3 * IN;
/** End of the pin deck (start of the pit). */
export const PIN_DECK_END_Z = HEADPIN_Z - 34.1875 * IN;
export const PIT_DEPTH = 0.35;
export const PIT_END_Z = PIN_DECK_END_Z - 0.75;

export const APPROACH_LENGTH = 15 * FT;
export const GUTTER_WIDTH = 9.25 * IN;
export const GUTTER_DEPTH = 1.875 * IN;
export const KICKBACK_HEIGHT = 0.6;

/** The targeting arrows sit 15 ft past the foul line. */
export const ARROWS_DISTANCE = 15 * FT;
/** Boards the seven arrows sit on (from the right). */
export const ARROW_BOARDS = [5, 10, 15, 20, 25, 30, 35];
/** Dots at 7 ft (guide dots). */
export const GUIDE_DOTS_DISTANCE = 7 * FT;
export const GUIDE_DOT_BOARDS = [3, 5, 8, 11, 14, 26, 29, 32, 35, 37];

/** x coordinate of the centre of a board (board counted from the right). Fractions allowed. */
export function boardToX(board: number): number {
  return HALF_WIDTH - (board - 0.5) * BOARD_WIDTH;
}

/** Board (counted from the right, fractional) for an x coordinate. */
export function xToBoard(x: number): number {
  return (HALF_WIDTH - x) / BOARD_WIDTH + 0.5;
}

/** Converts between right-handed and left-handed board numbering. */
export function mirrorBoard(board: number): number {
  return BOARDS + 1 - board;
}

export const PIN_SPACING = 12 * IN;
const ROW = PIN_SPACING * dsin(Math.PI / 3);

/** Pin spots, index 0 = pin 1 (head pin). Pin 7 is the back-left corner, pin 10 back-right. */
export const PIN_SPOTS: ReadonlyArray<{ x: number; z: number }> = [
  { x: 0, z: HEADPIN_Z },
  { x: -6 * IN, z: HEADPIN_Z - ROW },
  { x: 6 * IN, z: HEADPIN_Z - ROW },
  { x: -12 * IN, z: HEADPIN_Z - 2 * ROW },
  { x: 0, z: HEADPIN_Z - 2 * ROW },
  { x: 12 * IN, z: HEADPIN_Z - 2 * ROW },
  { x: -18 * IN, z: HEADPIN_Z - 3 * ROW },
  { x: -6 * IN, z: HEADPIN_Z - 3 * ROW },
  { x: 6 * IN, z: HEADPIN_Z - 3 * ROW },
  { x: 18 * IN, z: HEADPIN_Z - 3 * ROW },
];

/** Pin dimensions (USBC). */
export const PIN_HEIGHT = 15 * IN;
export const PIN_MASS = 1.53; // 3 lb 6 oz
/** Height of the pin's centre of gravity above its base. */
export const PIN_COG_HEIGHT = 5.75 * IN;

/**
 * Pin profile as [height, radius] pairs in inches, base to top. Approximated
 * from the USBC pin drawing.
 */
export const PIN_PROFILE_IN: ReadonlyArray<[number, number]> = [
  [0, 0],
  [0, 1.0],
  [0.4, 1.2],
  [1.0, 1.5],
  [2.0, 1.86],
  [3.0, 2.12],
  [3.75, 2.28],
  [4.5, 2.383],
  [5.25, 2.37],
  [6.0, 2.3],
  [7.0, 2.11],
  [8.0, 1.8],
  [9.0, 1.42],
  [9.75, 1.12],
  [10.5, 0.94],
  [10.875, 0.9],
  [11.5, 0.95],
  [12.25, 1.1],
  [13.0, 1.23],
  [13.5, 1.27],
  [14.0, 1.22],
  [14.5, 1.0],
  [14.8, 0.65],
  [15.0, 0],
];

/** Every adjacent pair of pins in the rack (used for split detection). */
export const PIN_NEIGHBOURS: ReadonlyArray<ReadonlyArray<number>> = [
  [2, 3], // 1
  [1, 3, 4, 5, 8], // 2
  [1, 2, 5, 6, 9], // 3
  [2, 5, 7, 8], // 4
  [2, 3, 4, 6, 8, 9], // 5
  [3, 5, 9, 10], // 6
  [4, 8], // 7
  [4, 5, 7, 9], // 8
  [5, 6, 8, 10], // 9
  [6, 9], // 10
];
