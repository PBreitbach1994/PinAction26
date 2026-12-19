import { PIN_NEIGHBOURS, PIN_SPOTS, mirrorBoard, xToBoard } from './lane';
import type { Hand } from './bowler';

/**
 * The spare coach: where to send the ball at a leave.
 *
 * The usual spare-shooting rules: hit the front ("key") pin of the leave; if
 * pins stand behind it to one side, hit the key pin on the other side, so
 * the ball drives through into them. On a split, go for the side with more
 * pins (or, between equals, the one on your hand side). Stand across the lane
 * from the pins (the idea behind the 3-6-9 system), so the ball crosses the
 * lane at an angle and the gutter is farther away.
 */
export interface SparePlan {
  keyPin: number;
  /** Board (hand-relative) the ball should be on at the pins. */
  board: number;
  /** Where to stand (laydown board, hand-relative). */
  laydown: number;
  split: boolean;
  /** Pins the plan is going for (all of them, or one side of a split). */
  target: number[];
  advice: string;
}

/** A pin's board, counted from the bowler's hand side. */
export function pinBoard(pin: number, hand: Hand): number {
  const b = xToBoard(PIN_SPOTS[pin - 1].x);
  return hand === 'right' ? b : mirrorBoard(b);
}

/** Groups of standing pins that touch (more than one group = a split). */
function groups(standing: number[]): number[][] {
  const left = new Set(standing);
  const out: number[][] = [];
  for (const start of standing) {
    if (!left.has(start)) continue;
    const g: number[] = [];
    const stack = [start];
    left.delete(start);
    while (stack.length) {
      const p = stack.pop()!;
      g.push(p);
      for (const n of PIN_NEIGHBOURS[p - 1])
        if (left.has(n)) {
          left.delete(n);
          stack.push(n);
        }
    }
    out.push(g.sort((a, b) => a - b));
  }
  return out;
}

export function sparePlan(standing: number[], hand: Hand): SparePlan | null {
  if (!standing.length || standing.length === 10) return null;
  const gs = groups(standing);
  const split = gs.length > 1 && !standing.includes(1);
  let target = standing;
  if (gs.length > 1) {
    // The bigger side; between equals, the one nearer the bowler's hand side (lower boards).
    const avg = (g: number[]) => g.reduce((s, p) => s + pinBoard(p, hand), 0) / g.length;
    target = [...gs].sort((a, b) => b.length - a.length || avg(a) - avg(b))[0];
  }
  // Key pin: the one nearest the bowler (lowest row; PIN_SPOTS z is larger nearer the foul line).
  const keyPin = [...target].sort((a, b) => PIN_SPOTS[b - 1].z - PIN_SPOTS[a - 1].z || a - b)[0];
  const keyBoard = pinBoard(keyPin, hand);
  const others = target.filter((p) => p !== keyPin);
  let board = keyBoard;
  if (others.length) {
    const mean = others.reduce((s, p) => s + pinBoard(p, hand), 0) / others.length;
    if (Math.abs(mean - keyBoard) > 0.5) board += Math.sign(keyBoard - mean) * 1.5;
    // Pins on both sides (the bucket): the pocket on the middle-of-the-lane side, like the 2-5 for a 2-4-5-8.
    else if (Math.abs(keyBoard - 20) > 0.5) board += Math.sign(20 - keyBoard) * 1.5;
  }
  // Cross-lane: mirror the target board about the middle (board 20), within the lane.
  const laydown = Math.round(Math.min(35, Math.max(5, 40 - board)));
  const names = (pins: number[]) => pins.join('-');
  // Higher boards are to the left for a right-hander, to the right for a left-hander.
  const side = board > keyBoard === (hand === 'right') ? 'left' : 'right';
  const advice = split
    ? `Split (${names(standing)}): go for the ${names(target)}. Hit the ${keyPin} pin${board === keyBoard ? '' : ` on its ${side} side`}.`
    : target.length === 1
      ? `Single pin: hit the ${keyPin} square.`
      : `Hit the ${keyPin} pin${board === keyBoard ? ' full' : ` on its ${side} side`} to carry the ${names(others)}.`;
  // (For a cluster with the key pin in the middle of the lane, "full" is right: the 1-2-3, the 5-8-9.)
  return { keyPin, board: Math.round(board * 2) / 2, laydown, split, target, advice };
}
