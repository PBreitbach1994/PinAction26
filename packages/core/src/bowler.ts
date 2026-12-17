/**
 * Bowler styles. These define the physical "stroke" a player has; career
 * mode will grow them over time.
 */
export interface BowlerStyle {
  id: string;
  name: string;
  description: string;
  /** Rev rate in rpm at a normal release. */
  revRate: number;
  /** Axis tilt in degrees (0 = rolls on a vertical track, higher = more spin like a top). */
  axisTilt: number;
  /** Comfortable speed range (mph) the power meter maps onto. */
  speedRange: [number, number];
  /** Width of the timing release window; larger is more forgiving. */
  accuracy: number;
  /**
   * A sensible starting line on a fresh house shot (from `npm run tune`):
   * laydown board, target board at the arrows and axis rotation.
   */
  defaultAim: Aim;
}

export interface Aim {
  laydownBoard: number;
  targetBoard: number;
  axisRotationDeg: number;
}

export const BOWLER_STYLES: BowlerStyle[] = [
  {
    id: 'straight',
    name: 'Straight Shooter',
    description: 'Low revs and lots of axis tilt. Easy to control; hardly hooks.',
    revRate: 180,
    axisTilt: 30,
    speedRange: [11, 19],
    accuracy: 1.2,
    defaultAim: { laydownBoard: 17, targetBoard: 16.5, axisRotationDeg: 15 },
  },
  {
    id: 'stroker',
    name: 'Stroker',
    description: 'Smooth and accurate with a gentle hook. Lives in the pocket.',
    revRate: 280,
    axisTilt: 18,
    speedRange: [13, 20],
    accuracy: 1.1,
    defaultAim: { laydownBoard: 12, targetBoard: 10, axisRotationDeg: 40 },
  },
  {
    id: 'tweener',
    name: 'Tweener',
    description: 'In between: medium revs and medium hook. The most common style.',
    revRate: 360,
    axisTilt: 14,
    speedRange: [14, 21],
    accuracy: 1.0,
    defaultAim: { laydownBoard: 14, targetBoard: 10.5, axisRotationDeg: 45 },
  },
  {
    id: 'cranker',
    name: 'Cranker',
    description: 'Big revs and a big hook. Powerful, but harder to keep under control.',
    revRate: 460,
    axisTilt: 11,
    speedRange: [15, 22],
    accuracy: 0.85,
    defaultAim: { laydownBoard: 18, targetBoard: 12.5, axisRotationDeg: 55 },
  },
  {
    id: 'two-handed',
    name: 'Two-Handed',
    description: 'No thumb in the ball and huge revs, with a very big hook.',
    revRate: 540,
    axisTilt: 8,
    speedRange: [15, 21],
    accuracy: 0.8,
    defaultAim: { laydownBoard: 24, targetBoard: 16, axisRotationDeg: 60 },
  },
];

export function getStyle(id: string): BowlerStyle {
  return BOWLER_STYLES.find((s) => s.id === id) ?? BOWLER_STYLES[2];
}

export type Hand = 'right' | 'left';
