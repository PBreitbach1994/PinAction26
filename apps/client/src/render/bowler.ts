import * as THREE from 'three';
import { DEFAULT_LOOK, type BowlerLook, type Hand } from '@pinaction/core';

/**
 * The bowler on the approach: a simple jointed figure (no model files),
 * posed each frame from the swing.
 *
 * The timing meter maps onto a real swing: while the power marker rises the
 * ball goes back (the backswing grows with it) and the bowler takes the first
 * steps; as the marker falls to the sweet spot the ball comes down and
 * through, the last steps and the slide end at the foul line, and the ball
 * leaves the hand at the bottom of the swing. After the release the bowler
 * holds the follow-through.
 *
 * Purely visual: nothing here affects the throw.
 */

/** Where the stance is (behind the aiming camera) and where the slide ends. */
export const STANCE_Z = 4.4;
export const SLIDE_Z = 0.55;
/** How far the ball hand is from the middle of the body. */
const BALL_SIDE = 0.24;
const BACKSWING = 1.9; // radians at full power (about 110 degrees)

export interface SwingPose {
  /** 0 = stance, 1 = the slide at the foul line. */
  progress: number;
  /** Arm angle: 0 hanging, negative behind, positive in front (radians). */
  arm: number;
  /** Ball released: the hand is empty and the arm follows through. */
  released: boolean;
}

/** The pose for the meter's state (see the class comment). */
export function swingPose(phase: 'idle' | 'power' | 'release' | 'done', position: number, power: number): SwingPose {
  if (phase === 'idle') return { progress: 0, arm: 0.35, released: false };
  if (phase === 'power') {
    const p = Math.max(0, Math.min(1, position));
    // Push-away first (ball forward), then down and back.
    const arm = p < 0.15 ? 0.35 + (p / 0.15) * 0.25 : 0.6 - ((p - 0.15) / 0.85) * (0.6 + BACKSWING * Math.max(p, 0.3));
    return { progress: 0.5 * p, arm, released: false };
  }
  // Release phase: from the top of the backswing (position = power) down to the bottom (position = 0).
  const top = -BACKSWING * Math.max(power, 0.3);
  const f = power > 0 ? Math.max(0, Math.min(1.2, 1 - position / power)) : 1;
  const start = 0.5 * power;
  return { progress: Math.min(1, start + (1 - start) * Math.min(1, f)), arm: top * (1 - f), released: phase === 'done' };
}

type Part = { pivot: THREE.Group; mesh: THREE.Mesh };

export class BowlerFigure {
  readonly group = new THREE.Group();
  private body = new THREE.Group();
  private torso = new THREE.Group();
  private hand: Hand = 'right';
  private ballArm!: { shoulder: THREE.Group; elbow: THREE.Group; anchor: THREE.Object3D };
  private freeArm!: { shoulder: THREE.Group; elbow: THREE.Group };
  private legs: { hip: THREE.Group; knee: THREE.Group }[] = [];
  private shirt = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.7 });
  private sleeve = new THREE.MeshStandardMaterial({ color: '#ff3d7f', roughness: 0.7 });
  /** The jersey's texture (none outside a browser, e.g. in unit tests). */
  private jerseyCanvas: HTMLCanvasElement | null = typeof document === 'undefined' ? null : document.createElement('canvas');
  private jerseyTexture: THREE.CanvasTexture | null = null;
  private lookKey = '';
  private pants = new THREE.MeshStandardMaterial({ color: '#1d2233', roughness: 0.8 });
  private skin = new THREE.MeshStandardMaterial({ color: '#d9a27a', roughness: 0.6 });
  private shoes = new THREE.MeshStandardMaterial({ color: '#f2f2f2', roughness: 0.5 });
  private x = 0;
  private z = STANCE_Z;
  private pose: SwingPose = { progress: 0, arm: 0.35, released: false };
  private followTime = 0;
  /** Extra slide at the line in metres (negative: stops short). */
  slideOffset = 0;

  constructor() {
    if (this.jerseyCanvas) {
      this.jerseyCanvas.width = 512;
      this.jerseyCanvas.height = 256;
      this.jerseyTexture = new THREE.CanvasTexture(this.jerseyCanvas);
      this.jerseyTexture.colorSpace = THREE.SRGBColorSpace;
      // A capsule's texture starts on its -x side; the back (+z, facing the camera) is a quarter of the way
      // round. Shift it so the middle of the jersey picture (name and number) is on the back.
      this.jerseyTexture.wrapS = THREE.RepeatWrapping;
      this.jerseyTexture.offset.x = 0.25;
      this.shirt.map = this.jerseyTexture;
    }
    this.group.add(this.body);
    this.body.position.y = 0.95; // hips
    this.body.add(this.torso);
    const torso = this.capsule(0.15, 0.4, this.shirt);
    torso.position.y = 0.3;
    this.torso.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 12), this.skin);
    head.position.y = 0.72;
    this.torso.add(head);

    const arm = (side: number) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.22, 0.56, 0);
      this.torso.add(shoulder);
      const upper = this.limb(0.05, 0.28, this.sleeve);
      shoulder.add(upper.pivot);
      const elbow = new THREE.Group();
      elbow.position.y = -0.3;
      shoulder.add(elbow);
      const lower = this.limb(0.045, 0.26, this.skin);
      elbow.add(lower.pivot);
      const anchor = new THREE.Object3D();
      anchor.position.y = -0.3;
      elbow.add(anchor);
      return { shoulder, elbow, anchor };
    };
    const right = arm(1);
    const left = arm(-1);
    this.ballArm = right;
    this.freeArm = left;
    (this.group.userData as { arms: unknown }).arms = { right, left };

    for (const side of [1, -1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.1, 0, 0);
      this.body.add(hip);
      hip.add(this.limb(0.07, 0.42, this.pants).pivot);
      const knee = new THREE.Group();
      knee.position.y = -0.45;
      hip.add(knee);
      knee.add(this.limb(0.06, 0.4, this.pants).pivot);
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 0.27), this.shoes);
      shoe.position.set(0, -0.47, -0.06);
      knee.add(shoe);
      this.legs.push({ hip, knee });
    }
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = true;
    });
    this.setHand('right');
    this.setLook(DEFAULT_LOOK);
  }

  /** Dresses the bowler (jersey pattern and colours, number and name on the back...). */
  setLook(look: BowlerLook) {
    const key = JSON.stringify(look);
    if (key === this.lookKey) return;
    this.lookKey = key;
    this.sleeve.color.set(look.pattern === 'sleeves' ? look.accent : look.jersey);
    this.pants.color.set(look.pants);
    this.shoes.color.set(look.shoes);
    this.skin.color.set(look.skin);
    if (this.jerseyCanvas && this.jerseyTexture) {
      drawJersey(this.jerseyCanvas, look);
      this.jerseyTexture.needsUpdate = true;
    } else this.shirt.color.set(look.jersey);
  }

  private capsule(r: number, len: number, mat: THREE.Material) {
    return new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, 10), mat);
  }

  /** A limb hanging down from its pivot. */
  private limb(r: number, len: number, mat: THREE.Material): Part {
    const pivot = new THREE.Group();
    const mesh = this.capsule(r, len, mat);
    mesh.position.y = -len / 2 - r * 0.5;
    pivot.add(mesh);
    return { pivot, mesh };
  }

  setHand(hand: Hand) {
    this.hand = hand;
    const arms = (this.group.userData as { arms: { right: BowlerFigure['ballArm']; left: BowlerFigure['ballArm'] } }).arms;
    this.ballArm = hand === 'right' ? arms.right : arms.left;
    this.freeArm = hand === 'right' ? arms.left : arms.right;
  }

  /** Stands on the approach, lined up so the ball goes down at `ballX`. */
  stance(ballX: number, hand: Hand) {
    this.setHand(hand);
    this.x = ballX - (hand === 'right' ? 1 : -1) * BALL_SIDE;
    this.followTime = 0;
    this.setPose({ progress: 0, arm: 0.35, released: false });
  }

  setPose(p: SwingPose) {
    if (p.released && !this.pose.released) this.followTime = 0;
    this.pose = p;
    this.apply(0);
  }

  /** Released: hold the follow-through (the arm finishes high). */
  tick(dt: number) {
    if (!this.pose.released) return;
    this.followTime += dt;
    this.apply(this.followTime);
  }

  /** Where the ball sits in the hand (world space). */
  ballPosition(out: THREE.Vector3, radius: number): THREE.Vector3 {
    this.group.updateMatrixWorld(true);
    this.ballArm.anchor.getWorldPosition(out);
    out.y -= radius * 0.6;
    return out;
  }

  get position() {
    return { x: this.x, z: this.z };
  }

  private apply(follow: number) {
    const { progress, released } = this.pose;
    const side = this.hand === 'right' ? 1 : -1;
    // Four steps and a slide; the last 15% is the slide.
    const walk = Math.min(1, progress / 0.85);
    this.z = STANCE_Z + (SLIDE_Z - this.slideOffset - STANCE_Z) * (1 - (1 - progress) ** 1.15);
    this.group.position.set(this.x, 0, this.z);
    const step = walk * 4; // 0..4
    const phase = step * Math.PI;
    const sliding = progress > 0.85;
    // Upright in the stance, leaning well forward at the line (the ball comes off low).
    const lean = 0.1 + 0.55 * Math.min(1, progress * 1.2);
    this.torso.rotation.x = -lean;
    // Hips drop into the slide.
    this.body.position.y = 0.95 - 0.32 * Math.max(0, (progress - 0.6) / 0.4) - 0.02 * Math.abs(Math.sin(phase));
    // Legs: the ball-side leg steps first. In the slide the other leg is forward and bent, the ball-side leg trails behind.
    for (const [i, leg] of this.legs.entries()) {
      const isBallSide = (i === 0 ? 1 : -1) === side;
      const swing = Math.sin(phase + (isBallSide ? 0 : Math.PI)) * 0.55 * (progress > 0 ? 1 : 0);
      if (sliding) {
        const s = (progress - 0.85) / 0.15;
        leg.hip.rotation.x = isBallSide ? swing * (1 - s) + -0.9 * s : swing * (1 - s) + 0.75 * s;
        leg.knee.rotation.x = isBallSide ? 0.2 * s : -0.9 * s;
      } else {
        leg.hip.rotation.x = swing;
        leg.knee.rotation.x = -Math.max(0, -swing) * 0.9 - 0.05;
      }
    }
    // Arms: the ball arm swings; the other arm goes out for balance.
    const arm = released ? Math.min(2.6, 0.2 + follow * 6) : this.pose.arm;
    // The pose's angle is against the vertical; the shoulder sits on the leaning torso.
    this.ballArm.shoulder.rotation.set(arm + lean, 0, side * 0.08);
    this.ballArm.elbow.rotation.x = progress === 0 && !released ? 1.2 : released ? 0.15 : 0.05;
    const balance = 0.25 + 0.95 * Math.min(1, progress * 1.4);
    this.freeArm.shoulder.rotation.set(0.25 * progress, 0, -side * balance);
    this.freeArm.elbow.rotation.x = 0.2;
    // Turn slightly towards the target in the stance.
    this.group.rotation.y = 0;
  }
}

/**
 * Paints the jersey: the texture wraps once round the torso with its middle
 * (x = 0.5) on the back and its top at the shoulders.
 */
export function drawJersey(canvas: HTMLCanvasElement, look: BowlerLook) {
  const g = canvas.getContext('2d');
  if (!g) return;
  const w = canvas.width;
  const h = canvas.height;
  g.fillStyle = look.jersey;
  g.fillRect(0, 0, w, h);
  g.fillStyle = look.accent;
  if (look.pattern === 'stripes') {
    for (let y = h * 0.18; y < h * 0.85; y += h * 0.14) g.fillRect(0, y, w, h * 0.055);
  } else if (look.pattern === 'panel') {
    // A retro bowling shirt: contrasting panels down the front and back.
    for (const x of [0.5, 0, 1]) g.fillRect(x * w - w * 0.07, 0, w * 0.14, h);
    g.fillStyle = look.jersey;
    g.fillRect(0.5 * w - w * 0.03, 0, w * 0.06, h);
  } else if (look.pattern === 'sash') {
    g.save();
    g.beginPath();
    g.moveTo(0, h * 0.15);
    g.lineTo(w * 0.15, h * 0.15);
    g.lineTo(w, h * 0.9);
    g.lineTo(w * 0.85, h * 0.9);
    g.closePath();
    g.fill();
    g.restore();
  }
  // Name and number on the back.
  if (look.number !== null || look.backName) {
    const ink = look.pattern === 'solid' || look.pattern === 'sleeves' ? look.accent : contrast(look.jersey);
    g.fillStyle = ink;
    g.strokeStyle = look.jersey;
    g.lineWidth = 6;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    // The back is only a quarter of the way round, so letters are drawn wide to look right on the body.
    const text = (t: string, y: number, size: number, weight: number) => {
      g.save();
      g.translate(w * 0.5, y);
      g.scale(1.8, 1);
      g.font = `${weight} ${Math.round(size)}px system-ui, sans-serif`;
      g.strokeText(t, 0, 0);
      g.fillText(t, 0, 0);
      g.restore();
    };
    if (look.backName) text(look.backName, h * 0.26, h * 0.11, 800);
    if (look.number !== null) text(String(look.number), h * 0.53, h * 0.34, 900);
  }
}

/** Black or white, whichever reads better on a colour. */
function contrast(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? '#111111' : '#ffffff';
}
