import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  APPROACH_LENGTH,
  ARROWS_DISTANCE,
  BALL_RADIUS,
  BOARDS,
  FEET,
  getBall,
  GUTTER_DEPTH,
  GUTTER_WIDTH,
  HALF_WIDTH,
  handBoardToX,
  HEADPIN_Z,
  IN,
  LANE_WIDTH,
  oilCoverage,
  PIN_DECK_END_Z,
  PIN_PROFILE_IN,
  PIN_SPOTS,
  PIT_DEPTH,
  PIT_END_Z,
  type BodyPose,
  type Hand,
  type OilGrid,
  type Vec3,
} from '@pinaction/core';
import { approachTexture, ballTexture, LANE_TEX_LENGTH, laneTexture, pinTexture } from './textures';
import { buildCenter, type CenterBuild } from './centerScene';
import { themeFor, type CenterTheme } from './centers';
import { BowlerFigure, type SwingPose } from './bowler';
import type { BowlerLook } from '@pinaction/core';
import type { Quality } from '../settings';

/** Distance between lane centres (lane + two gutters + capping). */
const LANE_PITCH = LANE_WIDTH + 2 * GUTTER_WIDTH + 0.14;
/** Pairs drawn on each side of yours. */
const PAIRS_EACH_SIDE = 1;
/** The pair shown for a practice lane without a number. */
const PRACTICE_PAIR = 7;

export type CameraMode = 'aim' | 'approach' | 'follow' | 'pins';

/**
 * Everything drawn in 3D. It holds no game state: each frame the controller
 * passes in poses from the simulation.
 */
export class LaneScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.05, 200);
  private pins: THREE.Mesh[] = [];
  private ball: THREE.Mesh;
  private ballMaterial: THREE.MeshPhysicalMaterial;
  private currentBallId = '';
  private aimLine: THREE.Mesh;
  private aimTarget: THREE.Mesh;
  private trail: THREE.Mesh;
  private oilMesh: THREE.Mesh;
  private oilTexture: THREE.DataTexture;
  /**
   * The lanes around yours. The lane being bowled on is always at x = 0, so
   * there is one set for bowling on the left lane of the pair (its partner is
   * on the right) and one for the right lane.
   */
  private around: { partner: THREE.Group; others: THREE.Group }[] = [];
  /** The first (odd) lane of the pair, and which of the two is being bowled on. */
  private leftLane = PRACTICE_PAIR;
  private side: 0 | 1 = 0;
  private sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private laneLights: THREE.PointLight[] = [];
  private pinSpot: THREE.SpotLight;
  /** The bowling center around the lanes (walls, ceiling, masking units...). */
  private center: (CenterBuild & { leftLane: number }) | null = null;
  private centerId = '';
  private quality: Quality = 'high';
  private camPos = new THREE.Vector3(0, 1.5, 3);
  private camLook = new THREE.Vector3(0, 0, -18);
  private camMode: CameraMode = 'aim';
  private aimX = 0;
  /** The bowler on the approach. */
  private bowler = new BowlerFigure();
  private showBowler = true;
  private handTmp = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    this.scene.background = new THREE.Color('#07080f');
    this.scene.fog = new THREE.Fog('#07080f', 22, 45);

    this.hemi = new THREE.HemisphereLight('#bcc8ff', '#2a1a10', 0.45);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#fff3e0', 1.6);
    this.sun.position.set(1.5, 6, HEADPIN_Z + 4);
    this.sun.target.position.set(0, 0, HEADPIN_Z - 0.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -1.6;
    sc.right = 1.6;
    sc.top = 2.2;
    sc.bottom = -2.2;
    sc.near = 1;
    sc.far = 14;
    this.sun.shadow.bias = -0.0004;
    this.scene.add(this.sun, this.sun.target);
    // Light along the lane.
    for (let z = -2; z > HEADPIN_Z; z -= 5) {
      const l = new THREE.PointLight('#ffe7c4', 2.2, 9, 1.6);
      l.position.set(0, 2.6, z);
      this.laneLights.push(l);
      this.scene.add(l);
    }
    // Spot on the pin deck.
    const spot = new THREE.SpotLight('#ffffff', 25, 7, 0.6, 0.5, 1.2);
    spot.position.set(0, 2.2, HEADPIN_Z + 1.2);
    spot.target.position.set(0, 0, HEADPIN_Z - 0.5);
    this.pinSpot = spot;
    this.scene.add(spot, spot.target);

    this.scene.add(this.buildLane(true, 0));
    // The other lanes never move: draw them as a few merged meshes instead of ~80 separate ones.
    for (const side of [0, 1]) {
      const partner = new THREE.Group().add(this.buildLane(false, side === 0 ? 1 : -1));
      const others = new THREE.Group();
      for (let i = -2 * PAIRS_EACH_SIDE; i <= 2 * PAIRS_EACH_SIDE + 1; i++)
        if (i !== 0 && i !== 1) others.add(this.buildLane(false, i - side));
      const built = { partner: mergeStatic(partner), others: mergeStatic(others) };
      this.around.push(built);
      this.scene.add(built.partner, built.others);
    }
    this.setCenter('neon-nights');

    // Pins.
    const pinGeo = pinGeometry();
    const pinMat = new THREE.MeshPhysicalMaterial({ map: pinTexture(), roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 });
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(pinGeo, pinMat);
      m.castShadow = true;
      m.receiveShadow = true;
      m.visible = false;
      this.pins.push(m);
      this.scene.add(m);
    }

    // Ball.
    this.ballMaterial = new THREE.MeshPhysicalMaterial({ roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.05 });
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(BALL_RADIUS, 48, 32), this.ballMaterial);
    this.ball.castShadow = true;
    this.scene.add(this.ball);
    this.scene.add(this.bowler.group);

    // Aim line (laydown -> target arrow -> down the lane) and a marker on the target board.
    this.aimLine = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        color: '#2de2e6',
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      }),
    );
    this.aimLine.renderOrder = 2;
    this.aimTarget = new THREE.Mesh(
      new THREE.RingGeometry(0.045, 0.07, 32),
      new THREE.MeshBasicMaterial({
        color: '#2de2e6',
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      }),
    );
    this.aimTarget.rotation.x = -Math.PI / 2;
    this.aimTarget.renderOrder = 2;
    this.scene.add(this.aimLine, this.aimTarget);

    this.trail = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        color: '#ff3d7f',
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      }),
    );
    this.trail.renderOrder = 2;
    this.scene.add(this.trail);

    // Oil overlay: one texel per board per foot.
    this.oilTexture = new THREE.DataTexture(new Uint8Array(BOARDS * FEET * 4), BOARDS, FEET, THREE.RGBAFormat);
    this.oilTexture.magFilter = THREE.LinearFilter;
    this.oilTexture.minFilter = THREE.LinearFilter;
    const oilLen = FEET * 0.3048;
    this.oilMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(LANE_WIDTH, oilLen),
      new THREE.MeshBasicMaterial({ map: this.oilTexture, transparent: true, depthWrite: false }),
    );
    this.oilMesh.rotation.x = -Math.PI / 2;
    this.oilMesh.position.set(0, 0.0015, -oilLen / 2);
    this.oilMesh.visible = false;
    this.scene.add(this.oilMesh);
    this.warmUp();
  }

  private buildLane(active: boolean, offset: number): THREE.Group {
    const group = new THREE.Group();
    group.position.x = offset * LANE_PITCH;
    // Only the lane you bowl on gets the (costly) glossy finish; the others are plain.
    const lane = new THREE.Mesh(
      new THREE.PlaneGeometry(LANE_WIDTH, LANE_TEX_LENGTH),
      active
        ? new THREE.MeshPhysicalMaterial({ map: sharedLaneTexture(), roughness: 0.12, clearcoat: 0.8, clearcoatRoughness: 0.06 })
        : sharedFarLaneMaterial(),
    );
    lane.rotation.x = -Math.PI / 2;
    lane.position.z = -LANE_TEX_LENGTH / 2;
    lane.receiveShadow = true;
    group.add(lane);

    const approach = new THREE.Mesh(
      new THREE.PlaneGeometry(LANE_WIDTH + 2 * GUTTER_WIDTH, APPROACH_LENGTH),
      new THREE.MeshStandardMaterial({ map: sharedApproachTexture(), roughness: 0.35 }),
    );
    approach.rotation.x = -Math.PI / 2;
    approach.position.z = APPROACH_LENGTH / 2;
    approach.receiveShadow = true;
    group.add(approach);

    const metal = sharedGutterMaterial();
    const gutterLen = -PIN_DECK_END_Z;
    for (const s of [-1, 1]) {
      // Half a cylinder lying along the lane, opening upwards. With rotation.x
      // = +90 degrees a vertex at angle t lands at y = -r cos t, so the bottom
      // half is t in [-90, 90] degrees. scale.z (local) flattens it in world y.
      const gutter = new THREE.Mesh(
        new THREE.CylinderGeometry(GUTTER_WIDTH / 2, GUTTER_WIDTH / 2, gutterLen, 24, 1, true, -Math.PI / 2, Math.PI),
        metal,
      );
      gutter.rotation.x = Math.PI / 2;
      gutter.scale.z = (GUTTER_DEPTH * 2) / GUTTER_WIDTH;
      gutter.position.set(s * (HALF_WIDTH + GUTTER_WIDTH / 2), 0.0, -gutterLen / 2);
      gutter.receiveShadow = true;
      group.add(gutter);
      // Capping between lanes.
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, gutterLen + APPROACH_LENGTH * 0), sharedCappingMaterial());
      cap.position.set(s * (HALF_WIDTH + GUTTER_WIDTH + 0.07), 0.02, -gutterLen / 2);
      group.add(cap);
      // Kickback walls.
      const kb = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.9, HEADPIN_Z + 0.9 - PIT_END_Z), sharedKickbackMaterial());
      kb.position.set(s * (HALF_WIDTH + GUTTER_WIDTH + 0.06), 0.1, (HEADPIN_Z + 0.9 + PIT_END_Z) / 2);
      group.add(kb);
    }
    // Pit and back curtain.
    const pit = new THREE.Mesh(
      new THREE.BoxGeometry(LANE_WIDTH + 2 * GUTTER_WIDTH, 0.02, PIN_DECK_END_Z - PIT_END_Z),
      sharedDarkMaterial(),
    );
    pit.position.set(0, -PIT_DEPTH, (PIN_DECK_END_Z + PIT_END_Z) / 2);
    group.add(pit);
    const curtain = new THREE.Mesh(new THREE.PlaneGeometry(LANE_WIDTH + 2 * GUTTER_WIDTH + 0.14, 1.4), sharedDarkMaterial());
    curtain.position.set(0, 0.35, PIT_END_Z);
    group.add(curtain);
    if (!active) {
      // Static pins on neighbouring lanes.
      const pins = new THREE.InstancedMesh(sharedFarPinGeometry(), sharedFarPinMaterial(), 10);
      const m = new THREE.Matrix4();
      PIN_SPOTS.forEach((s, i) => pins.setMatrixAt(i, m.makeTranslation(s.x, 0, s.z)));
      group.add(pins);
    }
    return group;
  }

  /**
   * The lane the next ball is on (0: a practice lane). Odd lanes are the left
   * lane of their pair and even ones the right. Crossing to the other lane of
   * the pair leaves the camera where it was, so it moves across with you.
   */
  setLane(laneNumber: number) {
    const left = laneNumber ? laneNumber - ((laneNumber + 1) % 2) : PRACTICE_PAIR;
    const side = laneNumber && laneNumber % 2 === 0 ? 1 : 0;
    if (left !== this.leftLane) {
      this.leftLane = left;
      this.side = side;
      this.setCenter(this.centerId);
    } else if (side !== this.side) {
      const shift = (side - this.side) * LANE_PITCH;
      this.camPos.x -= shift;
      this.camLook.x -= shift;
      this.side = side;
    }
    this.placeAround();
  }

  /** Puts the room and the other lanes around the lane being bowled on. */
  private placeAround() {
    const high = this.quality === 'high';
    if (this.center) {
      this.center.group.position.x = -this.side * LANE_PITCH;
      this.center.setNeighboursVisible(high);
    }
    this.around.forEach((a, i) => {
      a.partner.visible = i === this.side; // the other lane of your pair shows on Low too
      a.others.visible = i === this.side && high;
    });
  }

  /** Switches the bowling center: walls, lights, masking units and fixtures. */
  setCenter(id: string) {
    const t: CenterTheme = themeFor(id);
    if (t.id === this.centerId && this.center?.leftLane === this.leftLane) return;
    this.centerId = t.id;
    if (this.center) {
      this.scene.remove(this.center.group);
      this.center.dispose();
    }
    this.center = {
      ...buildCenter(t, { lanePitch: LANE_PITCH, pairsEachSide: PAIRS_EACH_SIDE, leftLane: this.leftLane }),
      leftLane: this.leftLane,
    };
    this.placeAround();
    this.scene.add(this.center.group);
    this.scene.background = new THREE.Color(t.background);
    this.scene.fog = new THREE.Fog(t.background, t.fog[0], t.fog[1]);
    this.renderer.toneMappingExposure = t.exposure;
    this.scene.environmentIntensity = t.envIntensity;
    this.hemi.color.set(t.hemi.sky);
    this.hemi.groundColor.set(t.hemi.ground);
    this.hemiBase = t.hemi.intensity;
    this.hemi.intensity = t.hemi.intensity * (this.quality === 'high' ? 1 : 1.8);
    for (const l of this.laneLights) {
      l.color.set(t.laneLight.color);
      l.intensity = t.laneLight.intensity;
    }
    this.pinSpot.intensity = t.pinSpot;
    (sharedCappingMaterial() as THREE.MeshStandardMaterial).color.set(t.capping);
    (sharedKickbackMaterial() as THREE.MeshStandardMaterial).color.set(t.kickback);
    this.warmUp();
  }

  /**
   * Compiles every material's shaders now, including things not yet in view
   * (the bowler, behind the aiming camera), so nothing stalls the first time
   * it appears, such as the first swing.
   */
  private warmUp() {
    if (this.ball) this.renderer.compile(this.scene, this.camera);
  }

  /** Multiplies the screen's pixel ratio (the graphics governor lowers it on slow devices). */
  private resolutionScale = 1;
  /** The center's sky light (before Low brightens it). */
  private hemiBase = 0.45;

  setQuality(q: Quality, resolutionScale = this.resolutionScale) {
    this.quality = q;
    this.resolutionScale = resolutionScale;
    this.placeAround();
    // Very sharp screens (phones at 3x) would draw nine times the pixels: 1.5x looks the same at a fraction of the cost.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, q === 'high' ? 1.5 : 1) * resolutionScale);
    this.renderer.shadowMap.enabled = q === 'high';
    this.sun.castShadow = q === 'high';
    // Low: no lights along the lane (each one costs on every pixel); the sky light makes up for them.
    for (const l of this.laneLights) l.visible = q === 'high';
    this.hemi.intensity = this.hemiBase * (q === 'high' ? 1 : 1.8);
  }

  resize(width: number, height: number) {
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    // Portrait phones: widen the view so the lane fits.
    this.camera.fov = width / height < 0.8 ? 66 : 45;
    this.camera.updateProjectionMatrix();
  }

  setBall(ballId: string) {
    if (ballId === this.currentBallId) return;
    this.currentBallId = ballId;
    this.ballMaterial.map?.dispose();
    this.ballMaterial.map = ballTexture(getBall(ballId));
    this.ballMaterial.needsUpdate = true;
  }

  /** Shows the ball held on the approach at the laydown board. */
  holdBall(x: number) {
    this.ball.visible = true;
    this.ball.position.set(x, BALL_RADIUS, 0.45);
    this.aimX = x;
  }

  setBowlerVisible(visible: boolean) {
    this.showBowler = visible;
    this.bowler.group.visible = visible;
  }

  /** The bowler takes their stance for a ball going down at `ballX`. */
  bowlerStance(ballX: number, hand: Hand) {
    this.bowler.stance(ballX, hand);
  }

  /** Poses the bowler mid-swing; until the release the ball is in their hand. */
  bowlerSwing(pose: SwingPose) {
    this.bowler.setPose(pose);
    if (!pose.released && this.showBowler) {
      this.ball.visible = true;
      this.ball.position.copy(this.bowler.ballPosition(this.handTmp, BALL_RADIUS));
    }
  }

  /** The graphics hardware's name as the browser reports it (null if it won't say). */
  gpuName(): string | null {
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  }

  /** What the last frame drew (for ?debug). */
  stats() {
    const r = this.renderer.info.render;
    let lights = 0;
    let meshes = 0;
    this.scene.traverse((o) => {
      if ((o as THREE.Light).isLight && o.visible) lights++;
      if ((o as THREE.Mesh).isMesh && o.visible) meshes++;
    });
    return {
      calls: r.calls,
      triangles: r.triangles,
      lights,
      meshes,
      pixelRatio: this.renderer.getPixelRatio(),
      shadows: this.renderer.shadowMap.enabled,
    };
  }

  /** How far the slide carries (sticking stops short, a slick sole slides long). */
  bowlerSlideOffset(metres: number) {
    this.bowler.slideOffset = metres;
  }

  setBowlerLook(look: BowlerLook) {
    this.bowler.setLook(look);
  }

  bowlerTick(dt: number) {
    this.bowler.tick(dt);
  }

  syncBall(pose: BodyPose | null) {
    this.ball.visible = !!pose;
    if (!pose) return;
    this.ball.position.set(pose.position.x, pose.position.y, pose.position.z);
    this.ball.quaternion.set(pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w);
  }

  syncPins(poses: (BodyPose | null)[]) {
    poses.forEach((pose, i) => {
      const m = this.pins[i];
      m.visible = !!pose;
      if (!pose) return;
      m.position.set(pose.position.x, pose.position.y, pose.position.z);
      m.quaternion.set(pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w);
    });
  }

  /** Draws the aim line from the laydown board through the target arrow. */
  setAim(laydownBoard: number, targetBoard: number, hand: Hand, visible: boolean) {
    const x0 = handBoardToX(laydownBoard, hand);
    const xt = handBoardToX(targetBoard, hand);
    const far = 34 * 0.3048;
    const xf = Math.max(-HALF_WIDTH, Math.min(HALF_WIDTH, x0 + ((xt - x0) * far) / ARROWS_DISTANCE));
    this.aimLine.geometry.dispose();
    this.aimLine.geometry = ribbon(
      [
        { x: x0, y: 0, z: 0 },
        { x: xt, y: 0, z: -ARROWS_DISTANCE },
        { x: xf, y: 0, z: -far },
      ],
      0.028,
      true,
    );
    this.aimTarget.position.set(xt, 0.004, -ARROWS_DISTANCE);
    this.aimLine.visible = visible;
    this.aimTarget.visible = visible;
  }

  setTrail(path: Vec3[] | null) {
    if (!path || path.length < 2) {
      this.trail.visible = false;
      return;
    }
    this.trail.geometry.dispose();
    this.trail.geometry = ribbon(path, 0.035, false);
    this.trail.visible = true;
  }

  /** Paints the oil pattern (and its wear) onto the overlay. */
  setOil(grid: OilGrid, visible: boolean) {
    this.oilMesh.visible = visible;
    if (!visible) return;
    const data = this.oilTexture.image.data as Uint8Array;
    for (let f = 0; f < FEET; f++) {
      for (let b = 0; b < BOARDS; b++) {
        // Texture column 0 is the left edge = board 39.
        const units = grid.units[f][BOARDS - 1 - b];
        const c = oilCoverage(units);
        const i = (f * BOARDS + b) * 4;
        data[i] = 30;
        data[i + 1] = 140 + c * 80;
        data[i + 2] = 255;
        data[i + 3] = Math.round(c * 150);
      }
    }
    // Row 0 must be at the foul line: the plane's v=0 is its near end.
    this.oilTexture.flipY = false;
    this.oilTexture.needsUpdate = true;
  }

  setCamera(mode: CameraMode) {
    this.camMode = mode;
  }

  /** Moves the camera towards where the current mode wants it. */
  updateCamera(dt: number, ballPos: Vec3 | null) {
    const wantPos = new THREE.Vector3();
    const wantLook = new THREE.Vector3();
    const portrait = this.camera.aspect < 0.8;
    if (this.camMode === 'approach' && this.showBowler) {
      // Behind and above the bowler as they walk up.
      const b = this.bowler.position;
      wantPos.set(b.x * 0.7, portrait ? 2.6 : 2.3, b.z + (portrait ? 4.0 : 3.4));
      wantLook.set(b.x * 0.3, 0.4, b.z - 9);
    } else if (this.camMode === 'aim' || this.camMode === 'approach') {
      wantPos.set(this.aimX * 0.6, portrait ? 2.1 : 1.55, portrait ? 4.0 : 3.1);
      wantLook.set(this.aimX * 0.2, 0, portrait ? -8 : -10);
    } else if (this.camMode === 'follow' && ballPos) {
      const z = Math.max(ballPos.z + 2.4, HEADPIN_Z + 5);
      wantPos.set(ballPos.x * 0.5, 0.85, z);
      wantLook.set(ballPos.x * 0.3, 0.1, Math.min(ballPos.z - 4, HEADPIN_Z));
    } else {
      wantPos.set(0, 1.0, HEADPIN_Z + 3.6);
      wantLook.set(0, 0.15, HEADPIN_Z - 0.4);
    }
    const k = 1 - Math.exp(-dt * (this.camMode === 'follow' ? 6 : 3));
    this.camPos.lerp(wantPos, k);
    this.camLook.lerp(wantLook, k);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}

/**
 * A flat strip on the lane surface along a polyline (WebGL lines are only
 * one pixel wide on most devices). `dashed` leaves gaps every 15 cm.
 */
function ribbon(points: Vec3[], width: number, dashed: boolean): THREE.BufferGeometry {
  const pos: number[] = [];
  const y = 0.004;
  const quad = (ax: number, az: number, bx: number, bz: number) => {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    const nx = (-dz / len) * (width / 2);
    const nz = (dx / len) * (width / 2);
    pos.push(ax + nx, y, az + nz, ax - nx, y, az - nz, bx + nx, y, bz + nz);
    pos.push(bx + nx, y, bz + nz, ax - nx, y, az - nz, bx - nx, y, bz - nz);
  };
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (!dashed) {
      quad(a.x, a.z, b.x, b.z);
      continue;
    }
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    for (let d = 0; d < len; d += 0.15) {
      const t0 = d / len;
      const t1 = Math.min(1, (d + 0.09) / len);
      quad(a.x + (b.x - a.x) * t0, a.z + (b.z - a.z) * t0, a.x + (b.x - a.x) * t1, a.z + (b.z - a.z) * t1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/** Lathe geometry from the pin profile, sampled evenly by height so texture v maps to height. */
/**
 * The pin's shape. `samples` profile points up its height and `segments`
 * round it: the defaults are plenty for the pins you bowl at (a few hundred
 * triangles each); the pins on the other lanes, always far away, use fewer.
 */
function pinGeometry(samples = 30, segments = 20): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  const prof = PIN_PROFILE_IN.filter(([, r], i) => i > 0 || r > 0);
  for (let i = 0; i <= samples; i++) {
    const h = (i / samples) * 15;
    let r = 0;
    for (let k = 0; k < prof.length - 1; k++) {
      const [h0, r0] = prof[k];
      const [h1, r1] = prof[k + 1];
      if (h >= h0 && h <= h1) {
        const t = h1 === h0 ? 0 : (h - h0) / (h1 - h0);
        // Round the top off.
        r = r0 + (r1 - r0) * t;
        break;
      }
    }
    if (i === samples) r = 0;
    pts.push(new THREE.Vector2(Math.max(r, i === 0 ? 0.9 : 0.02) * IN, h * IN));
  }
  pts.unshift(new THREE.Vector2(0, 0));
  return new THREE.LatheGeometry(pts, segments);
}

/**
 * Bakes a group of static meshes into one mesh per material (and one
 * instanced mesh per instanced geometry): the same picture with far fewer
 * draw calls, which is what costs most on modest devices.
 */
export function mergeStatic(group: THREE.Group): THREE.Group {
  group.updateMatrixWorld(true);
  const byMaterial = new Map<THREE.Material, { geometries: THREE.BufferGeometry[]; receive: boolean; cast: boolean }>();
  const instanced = new Map<
    THREE.BufferGeometry,
    { material: THREE.Material; matrices: THREE.Matrix4[]; cast: boolean; receive: boolean }
  >();
  const m = new THREE.Matrix4();
  group.traverse((o) => {
    if (o instanceof THREE.InstancedMesh) {
      const entry = instanced.get(o.geometry) ?? {
        material: o.material as THREE.Material,
        matrices: [],
        cast: o.castShadow,
        receive: o.receiveShadow,
      };
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m);
        entry.matrices.push(new THREE.Matrix4().multiplyMatrices(o.matrixWorld, m));
      }
      instanced.set(o.geometry, entry);
    } else if (o instanceof THREE.Mesh && !Array.isArray(o.material)) {
      const g = o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
      const entry = byMaterial.get(o.material) ?? { geometries: [], receive: false, cast: false };
      entry.geometries.push(g);
      entry.receive ||= o.receiveShadow;
      entry.cast ||= o.castShadow;
      byMaterial.set(o.material, entry);
    }
  });
  const out = new THREE.Group();
  for (const [material, e] of byMaterial) {
    const indexed = e.geometries.filter((g) => g.index);
    const plain = e.geometries.filter((g) => !g.index);
    for (const list of [indexed, plain]) {
      if (!list.length) continue;
      const merged = mergeGeometries(list);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, material);
      mesh.receiveShadow = e.receive;
      mesh.castShadow = e.cast;
      out.add(mesh);
    }
    for (const g of e.geometries) g.dispose();
  }
  for (const [geometry, e] of instanced) {
    const mesh = new THREE.InstancedMesh(geometry, e.material, e.matrices.length);
    e.matrices.forEach((mat, i) => mesh.setMatrixAt(i, mat));
    mesh.castShadow = e.cast;
    mesh.receiveShadow = e.receive;
    out.add(mesh);
  }
  return out;
}

// Shared resources (built once, reused by every lane).
let farPinGeometry: THREE.LatheGeometry | null = null;
let farPinMaterial: THREE.MeshStandardMaterial | null = null;
let farLaneMaterial: THREE.MeshStandardMaterial | null = null;
function sharedFarPinGeometry() {
  return (farPinGeometry ??= pinGeometry(16, 10));
}
function sharedFarPinMaterial() {
  return (farPinMaterial ??= new THREE.MeshStandardMaterial({ map: pinTextureShared(), roughness: 0.3 }));
}
function sharedFarLaneMaterial() {
  return (farLaneMaterial ??= new THREE.MeshStandardMaterial({ map: sharedLaneTexture(), roughness: 0.25 }));
}
let laneTex: THREE.Texture | null = null;
let approachTex: THREE.Texture | null = null;
let pinTex: THREE.Texture | null = null;
let gutterMat: THREE.Material | null = null;
let cappingMat: THREE.Material | null = null;
let kickbackMat: THREE.Material | null = null;
let darkMat: THREE.Material | null = null;

function sharedLaneTexture() {
  if (!laneTex) {
    laneTex = laneTexture();
    laneTex.flipY = false;
  }
  return laneTex;
}
const sharedApproachTexture = () => (approachTex ??= approachTexture());
const pinTextureShared = () => (pinTex ??= pinTexture());
const sharedGutterMaterial = () =>
  (gutterMat ??= new THREE.MeshStandardMaterial({ color: '#8a8f99', metalness: 0.7, roughness: 0.35, side: THREE.DoubleSide }));
const sharedCappingMaterial = () => (cappingMat ??= new THREE.MeshStandardMaterial({ color: '#2a2440', roughness: 0.5 }));
const sharedKickbackMaterial = () => (kickbackMat ??= new THREE.MeshStandardMaterial({ color: '#241a3a', roughness: 0.6 }));
const sharedDarkMaterial = () => (darkMat ??= new THREE.MeshStandardMaterial({ color: '#050507', roughness: 1 }));
