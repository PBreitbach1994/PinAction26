import * as THREE from 'three';
import { APPROACH_LENGTH, GUTTER_WIDTH, HALF_WIDTH, HEADPIN_Z, PIN_DECK_END_Z, PIT_END_Z } from '@pinaction/core';
import { ceilingTexture, maskingTexture, monitorTexture, signTexture, wallTexture, type CenterTheme } from './centers';

/** A built bowling center, ready to add to the scene. */
export interface CenterBuild {
  group: THREE.Group;
  /** Neighbouring lanes' fixtures follow the graphics quality, like the lanes. */
  setNeighboursVisible(on: boolean): void;
  /** Frees the GPU memory (geometry, materials, textures). */
  dispose(): void;
}

const CEILING_Y = 3.2;
const FRONT_Z = APPROACH_LENGTH + 6;
const BACK_Z = PIT_END_Z - 0.6;

/**
 * Builds the room around the lanes for a center: floor, ceiling and light
 * panels, side walls, the back wall with the center's sign, a masking unit
 * over each lane, overhead score monitors, ball returns and neon.
 */
export function buildCenter(t: CenterTheme, opts: { lanePitch: number; neighbours: number; activeLaneNumber: number }): CenterBuild {
  const group = new THREE.Group();
  const neighbourItems = new THREE.Group();
  group.add(neighbourItems);
  const { lanePitch, neighbours } = opts;
  const width = lanePitch * (neighbours * 2 + 1) + 4;
  const length = FRONT_Z - BACK_Z;
  const midZ = (FRONT_Z + BACK_Z) / 2;

  const basic = (map: THREE.Texture) => new THREE.MeshBasicMaterial({ map, toneMapped: false });
  const std = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });

  // Floor around the approach (the settee area).
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(width, 12), std(t.floor, { roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -0.01, APPROACH_LENGTH + 6);
  group.add(floor);

  // Ceiling, with rows of light panels where the center has them.
  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(width, length),
    new THREE.MeshStandardMaterial({ map: ceilingTexture(t), roughness: 1 }),
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(0, CEILING_Y, midZ);
  group.add(ceiling);
  if (t.ceiling.panels) {
    const panelMat = new THREE.MeshBasicMaterial({ color: t.ceiling.panels, toneMapped: false });
    const panelGeo = new THREE.BoxGeometry(0.5, 0.02, 1.2);
    for (let i = -neighbours; i <= neighbours; i++) {
      for (let z = 2; z > HEADPIN_Z + 2; z -= 4) {
        const p = new THREE.Mesh(panelGeo, panelMat);
        p.position.set(i * lanePitch, CEILING_Y - 0.01, z);
        (i === 0 ? group : neighbourItems).add(p);
      }
    }
  }

  // Side walls.
  const wallTex = wallTexture(t, length);
  for (const s of [-1, 1]) {
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(length, CEILING_Y),
      new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.9 }),
    );
    wall.rotation.y = (s * -Math.PI) / 2;
    wall.position.set(s * (width / 2), CEILING_Y / 2, midZ);
    group.add(wall);
  }

  // Back wall above the pins, with the center's sign.
  const back = new THREE.Mesh(new THREE.PlaneGeometry(width, CEILING_Y), std(t.sign.background));
  back.position.set(0, CEILING_Y / 2, BACK_Z);
  group.add(back);
  const signW = Math.min(width - 1, 9);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(signW, signW / 8), basic(signTexture(t)));
  sign.position.set(0, 2.35, HEADPIN_Z - 0.4);
  group.add(sign);

  // Masking units over each lane (they hide the pinsetters).
  for (let i = -neighbours; i <= neighbours; i++) {
    const mask = new THREE.Mesh(
      new THREE.PlaneGeometry(lanePitch - 0.02, 0.45),
      basic(maskingTexture(t, opts.activeLaneNumber + i, i === 0)),
    );
    mask.position.set(i * lanePitch, 1.45, HEADPIN_Z - 0.35);
    (i === 0 ? group : neighbourItems).add(mask);
  }

  // Overhead score monitors, one per pair of lanes, over the front of the lanes.
  if (t.monitors) {
    const caseMat = std('#111318', { roughness: 0.5 });
    for (let i = -neighbours; i <= neighbours; i += 2) {
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.45), basic(monitorTexture(t, opts.activeLaneNumber + i)));
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.52, 0.08), caseMat);
      const m = new THREE.Group();
      box.position.z = -0.045;
      m.add(box, screen);
      m.position.set(i * lanePitch, 2.45, -1.2);
      m.rotation.x = -0.18;
      (i === 0 ? group : neighbourItems).add(m);
    }
  }

  // Ball returns between lanes, on the approach.
  if (t.ballReturns) {
    const hoodMat = std(t.capping, { roughness: 0.4, metalness: 0.3 });
    const railMat = std('#9aa0aa', { roughness: 0.3, metalness: 0.8 });
    for (let i = -neighbours; i < neighbours; i += 2) {
      const x = (i + 0.5) * lanePitch;
      const hood = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.55, 0.7), hoodMat);
      hood.position.set(x, 0.27, 1.6);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.06, 1.4), railMat);
      rail.position.set(x, 0.62, 2.5);
      const isNext = i === -1 || i === 0;
      (isNext ? group : neighbourItems).add(hood, rail);
    }
  }

  // Neon strips along the ceiling, and glowing lane edges under blacklight.
  t.neon.forEach((color, k) => {
    for (const s of [-1, 1]) {
      const neon = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, length - 4), new THREE.MeshBasicMaterial({ color, toneMapped: false }));
      neon.position.set(s * (width / 2 - 1 - k * 0.3), CEILING_Y - 0.2 - k * 0.1, midZ);
      group.add(neon);
    }
  });
  if (t.glow) {
    const glowMat = new THREE.MeshBasicMaterial({ color: t.glow, toneMapped: false });
    const len = -PIN_DECK_END_Z;
    for (let i = -neighbours; i <= neighbours; i++) {
      for (const s of [-1, 1]) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.012, len), glowMat);
        strip.position.set(i * lanePitch + s * (HALF_WIDTH + GUTTER_WIDTH + 0.07), 0.05, -len / 2);
        (i === 0 ? group : neighbourItems).add(strip);
      }
    }
  }

  return {
    group,
    setNeighboursVisible(on) {
      neighbourItems.visible = on;
    },
    dispose() {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
            m.dispose();
          }
        }
      });
    },
  };
}
