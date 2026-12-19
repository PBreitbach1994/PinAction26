import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BowlerFigure, SLIDE_Z, STANCE_Z, swingPose } from '../src/render/bowler';

describe('the bowler follows the timing meter', () => {
  it('rising power is the backswing and the first steps; harder shots swing higher', () => {
    const soft = swingPose('power', 0.4, 0);
    const hard = swingPose('power', 0.9, 0);
    expect(hard.arm).toBeLessThan(soft.arm); // further back
    expect(hard.progress).toBeGreaterThan(soft.progress);
    expect(hard.progress).toBeLessThanOrEqual(0.5);
    // The push-away: the ball goes forward first.
    expect(swingPose('power', 0.1, 0).arm).toBeGreaterThan(swingPose('idle', 0, 0).arm);
  });

  it('the falling marker brings the ball down; at the sweet spot the arm is straight down at the foul line', () => {
    const top = swingPose('release', 0.8, 0.8);
    const mid = swingPose('release', 0.4, 0.8);
    const bottom = swingPose('release', 0, 0.8);
    expect(top.arm).toBeLessThan(mid.arm);
    expect(bottom.arm).toBeCloseTo(0, 6);
    expect(bottom.progress).toBe(1);
    expect(top.progress).toBeLessThan(mid.progress);
    for (const p of [top, mid, bottom]) expect(p.released).toBe(false);
    expect(swingPose('done', 0, 0.8).released).toBe(true);
  });

  it('walks from the stance to the slide, with the ball in the hand on the correct side', () => {
    const b = new BowlerFigure();
    b.stance(0.3, 'right');
    expect(b.position.z).toBeCloseTo(STANCE_Z, 6);
    const ball = b.ballPosition(new THREE.Vector3(), 0.11);
    expect(ball.x).toBeGreaterThan(b.position.x); // right-handed: ball on the right (+x)
    b.setPose({ progress: 1, arm: 0, released: false });
    expect(b.position.z).toBeCloseTo(SLIDE_Z, 6);
    const low = b.ballPosition(new THREE.Vector3(), 0.11);
    expect(low.y).toBeLessThan(0.5); // down by the ankle at the release
    expect(low.y).toBeGreaterThan(0);

    b.stance(-0.3, 'left');
    expect(b.ballPosition(new THREE.Vector3(), 0.11).x).toBeLessThan(b.position.x);
  });
});
