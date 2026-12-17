import * as THREE from 'three';
import { getCenter } from '@pinaction/core';

/**
 * How each bowling center looks. Everything is drawn in code (canvas
 * textures), like the lane itself: no image files. The physics doesn't
 * change between centers.
 */
export interface CenterTheme {
  id: string;
  /** Sky colour behind everything, and fog. */
  background: string;
  fog: [near: number, far: number];
  exposure: number;
  /** How strongly shiny surfaces (the lane, the ball) reflect the room. */
  envIntensity: number;
  hemi: { sky: string; ground: string; intensity: number };
  /** The lights hanging along the lane, and the spot on the pins. */
  laneLight: { color: string; intensity: number };
  pinSpot: number;
  walls: WallStyle;
  ceiling: { color: string; panels: string | null };
  floor: string;
  capping: string;
  kickback: string;
  /** Glowing capping and gutter edges (blacklight). */
  glow: string | null;
  masking: MaskingStyle;
  /** Above the masking units, across the back wall. */
  sign: { text: string; color: string; glow: string; background: string };
  neon: string[];
  monitors: boolean;
  ballReturns: boolean;
}

type WallStyle =
  | { kind: 'panels'; base: string; accent: string }
  | { kind: 'wood'; base: string; accent: string }
  | { kind: 'stars'; base: string; accent: string }
  | { kind: 'stripes'; colors: string[] }
  | { kind: 'banners'; base: string; accent: string };

type MaskingStyle =
  | { kind: 'neon'; colors: string[] }
  | { kind: 'classic'; colors: string[] }
  | { kind: 'cosmic'; colors: string[] }
  | { kind: 'retro'; colors: string[] }
  | { kind: 'arena'; colors: string[] };

export const CENTER_THEMES: Record<string, CenterTheme> = {
  'neon-nights': {
    id: 'neon-nights',
    background: '#07080f',
    fog: [22, 45],
    exposure: 1.05,
    envIntensity: 0.55,
    hemi: { sky: '#bcc8ff', ground: '#2a1a10', intensity: 0.45 },
    laneLight: { color: '#ffe7c4', intensity: 2.2 },
    pinSpot: 25,
    walls: { kind: 'panels', base: '#140c26', accent: '#ff3d7f' },
    ceiling: { color: '#0d0b18', panels: null },
    floor: '#1a1030',
    capping: '#2a2440',
    kickback: '#241a3a',
    glow: null,
    masking: { kind: 'neon', colors: ['#ff3d7f', '#2de2e6', '#f9c80e'] },
    sign: { text: 'NEON NIGHTS BOWL', color: '#ffffff', glow: '#ff3d7f', background: '#0b0818' },
    neon: ['#ff3d7f', '#2de2e6'],
    monitors: true,
    ballReturns: true,
  },
  'maple-grove': {
    id: 'maple-grove',
    background: '#2a2522',
    fog: [30, 60],
    exposure: 1.15,
    envIntensity: 0.6,
    hemi: { sky: '#fff4e0', ground: '#4a3020', intensity: 0.9 },
    laneLight: { color: '#fff6e8', intensity: 2.6 },
    pinSpot: 22,
    walls: { kind: 'wood', base: '#7a4a28', accent: '#c8a070' },
    ceiling: { color: '#d8d2c4', panels: '#fffbf0' },
    floor: '#3a2a50',
    capping: '#6b4a2e',
    kickback: '#3b4a6b',
    glow: null,
    masking: { kind: 'classic', colors: ['#1f4fa0', '#c8202f', '#ffffff'] },
    sign: { text: 'MAPLE GROVE LANES', color: '#fff7e0', glow: '#000000', background: '#1f4fa0' },
    neon: [],
    monitors: true,
    ballReturns: true,
  },
  'orbit-cosmic': {
    id: 'orbit-cosmic',
    background: '#03010a',
    fog: [18, 40],
    exposure: 0.95,
    envIntensity: 0.12,
    hemi: { sky: '#6a3cff', ground: '#10002a', intensity: 0.35 },
    laneLight: { color: '#8f6bff', intensity: 1.4 },
    pinSpot: 18,
    walls: { kind: 'stars', base: '#05021a', accent: '#39ff14' },
    ceiling: { color: '#020108', panels: null },
    floor: '#0a0420',
    capping: '#14082e',
    kickback: '#0d0624',
    glow: '#39ff14',
    masking: { kind: 'cosmic', colors: ['#ff2bd6', '#39ff14', '#2de2e6', '#ffe600'] },
    sign: { text: 'ORBIT COSMIC BOWL', color: '#39ff14', glow: '#39ff14', background: '#05021a' },
    neon: ['#ff2bd6', '#39ff14', '#2de2e6'],
    monitors: true,
    ballReturns: true,
  },
  'starlite-72': {
    id: 'starlite-72',
    background: '#1e120a',
    fog: [24, 50],
    exposure: 1.1,
    envIntensity: 0.5,
    hemi: { sky: '#ffd29a', ground: '#3a2010', intensity: 0.7 },
    laneLight: { color: '#ffcf8a', intensity: 2.4 },
    pinSpot: 20,
    walls: { kind: 'stripes', colors: ['#5a3418', '#c8641e', '#e89c28', '#f2c94c', '#7a2e14'] },
    ceiling: { color: '#3a2414', panels: '#ffe2a8' },
    floor: '#6a2c14',
    capping: '#4a2a14',
    kickback: '#8a4a1a',
    glow: null,
    masking: { kind: 'retro', colors: ['#c8641e', '#e89c28', '#f2c94c', '#5a3418'] },
    sign: { text: "STARLITE '72", color: '#f2c94c', glow: '#c8641e', background: '#3a1e0c' },
    neon: ['#e89c28'],
    monitors: false,
    ballReturns: true,
  },
  'championship-arena': {
    id: 'championship-arena',
    background: '#0a0d14',
    fog: [35, 70],
    exposure: 1.2,
    envIntensity: 0.65,
    hemi: { sky: '#ffffff', ground: '#202430', intensity: 0.85 },
    laneLight: { color: '#ffffff', intensity: 3.2 },
    pinSpot: 34,
    walls: { kind: 'banners', base: '#0e1526', accent: '#f9c80e' },
    ceiling: { color: '#06080e', panels: '#ffffff' },
    floor: '#10141e',
    capping: '#1a2236',
    kickback: '#1a2236',
    glow: null,
    masking: { kind: 'arena', colors: ['#0a0d14', '#f9c80e', '#ffffff'] },
    sign: { text: 'CHAMPIONSHIP ARENA', color: '#f9c80e', glow: '#000000', background: '#0a0d14' },
    neon: [],
    monitors: true,
    ballReturns: false,
  },
};

export function themeFor(centerId: string | undefined): CenterTheme {
  return CENTER_THEMES[getCenter(centerId).id] ?? CENTER_THEMES['neon-nights'];
}

// ---------------------------------------------------------------- textures

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function texture(c: HTMLCanvasElement, repeat?: [number, number]) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  t.needsUpdate = true;
  return t;
}

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!] as const;
}

/** A repeating tile of the side walls (one tile ~4 m wide, the wall's height). */
export function wallTexture(t: CenterTheme, lengthM: number): THREE.CanvasTexture {
  const [c, g] = canvas(512, 512);
  const w = t.walls;
  const r = rng(7);
  if (w.kind === 'wood') {
    g.fillStyle = w.base;
    g.fillRect(0, 0, 512, 512);
    // Vertical paneling with grain and a chair rail.
    for (let x = 0; x < 512; x += 64) {
      g.fillStyle = `rgba(0,0,0,${0.12 + r() * 0.1})`;
      g.fillRect(x, 0, 3, 512);
      for (let i = 0; i < 18; i++) {
        g.strokeStyle = `rgba(40,20,5,${0.08 + r() * 0.1})`;
        g.beginPath();
        const gx = x + 6 + r() * 52;
        g.moveTo(gx, 0);
        g.bezierCurveTo(gx + 6, 170, gx - 6, 340, gx + 3, 512);
        g.stroke();
      }
    }
    g.fillStyle = w.accent;
    g.fillRect(0, 300, 512, 14);
    g.fillStyle = 'rgba(255,255,255,0.08)';
    g.fillRect(0, 300, 512, 3);
  } else if (w.kind === 'stars') {
    g.fillStyle = w.base;
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 260; i++) {
      g.fillStyle = r() < 0.15 ? w.accent : '#ffffff';
      g.globalAlpha = 0.3 + r() * 0.7;
      const s = r() < 0.05 ? 3 : 1.4;
      g.fillRect(r() * 512, r() * 512, s, s);
    }
    g.globalAlpha = 1;
    // A planet with a ring.
    const px = 120 + r() * 260;
    const py = 140 + r() * 200;
    const grad = g.createRadialGradient(px - 20, py - 20, 5, px, py, 60);
    grad.addColorStop(0, '#ff2bd6');
    grad.addColorStop(1, '#2a004a');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(px, py, 55, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#2de2e6';
    g.lineWidth = 4;
    g.beginPath();
    g.ellipse(px, py, 95, 22, -0.3, 0, Math.PI * 2);
    g.stroke();
  } else if (w.kind === 'stripes') {
    // Horizontal 70s supergraphic stripes on wood.
    g.fillStyle = '#4a2a14';
    g.fillRect(0, 0, 512, 512);
    w.colors.forEach((col, i) => {
      g.fillStyle = col;
      g.fillRect(0, 230 + i * 34, 512, 26);
    });
    g.fillStyle = 'rgba(0,0,0,0.25)';
    for (let x = 0; x < 512; x += 48) g.fillRect(x, 0, 2, 220);
  } else if (w.kind === 'banners') {
    g.fillStyle = w.base;
    g.fillRect(0, 0, 512, 512);
    // A hanging championship banner and a crowd band low down.
    g.fillStyle = '#16213a';
    g.fillRect(150, 40, 212, 280);
    g.fillStyle = w.accent;
    g.fillRect(150, 40, 212, 10);
    g.beginPath();
    g.moveTo(150, 320);
    g.lineTo(256, 360);
    g.lineTo(362, 320);
    g.fill();
    g.fillStyle = '#ffffff';
    g.textAlign = 'center';
    g.font = '900 40px system-ui, sans-serif';
    g.fillText('PRO', 256, 140);
    g.fillText('TOUR', 256, 190);
    g.font = '700 22px system-ui, sans-serif';
    g.fillStyle = w.accent;
    g.fillText('CHAMPIONS', 256, 250);
    for (let i = 0; i < 90; i++) {
      g.fillStyle = `hsl(${r() * 360},40%,${25 + r() * 25}%)`;
      const x = r() * 512;
      const y = 400 + r() * 100;
      g.beginPath();
      g.arc(x, y, 8, 0, Math.PI * 2);
      g.fill();
      g.fillRect(x - 9, y + 6, 18, 20);
    }
  } else {
    // Dark acoustic panels with a neon line.
    g.fillStyle = w.base;
    g.fillRect(0, 0, 512, 512);
    for (let x = 0; x < 512; x += 128) {
      g.fillStyle = 'rgba(255,255,255,0.04)';
      g.fillRect(x + 6, 20, 116, 260);
    }
    g.fillStyle = w.accent;
    g.globalAlpha = 0.8;
    g.fillRect(0, 300, 512, 5);
    g.globalAlpha = 1;
  }
  return texture(c, [Math.max(1, Math.round(lengthM / 4)), 1]);
}

/** The masking unit above one lane's pins. */
export function maskingTexture(t: CenterTheme, laneNumber: number, active: boolean): THREE.CanvasTexture {
  const [c, g] = canvas(1024, 256);
  const m = t.masking;
  const r = rng(laneNumber * 31 + 3);
  const cols = m.colors;
  g.textAlign = 'center';
  if (m.kind === 'classic') {
    g.fillStyle = cols[0];
    g.fillRect(0, 0, 1024, 256);
    g.fillStyle = cols[1];
    g.fillRect(0, 196, 1024, 30);
    g.fillStyle = cols[2];
    g.fillRect(0, 190, 1024, 6);
    // A row of pins and a ball.
    for (let i = 0; i < 5; i++) {
      const x = 90 + i * 50;
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.ellipse(x, 120, 16, 42, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = cols[1];
      g.fillRect(x - 14, 95, 28, 6);
    }
    g.fillStyle = '#111111';
    g.beginPath();
    g.arc(870, 120, 52, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#ffffff';
    g.font = '900 84px system-ui, sans-serif';
    g.fillText(String(laneNumber), 560, 150);
  } else if (m.kind === 'cosmic') {
    g.fillStyle = '#05021a';
    g.fillRect(0, 0, 1024, 256);
    for (let i = 0; i < 120; i++) {
      g.fillStyle = '#ffffff';
      g.globalAlpha = r();
      g.fillRect(r() * 1024, r() * 256, 2, 2);
    }
    g.globalAlpha = 1;
    for (let i = 0; i < 3; i++) {
      g.strokeStyle = cols[i];
      g.lineWidth = 8;
      g.shadowColor = cols[i];
      g.shadowBlur = 20;
      g.beginPath();
      g.arc(150 + i * 360 + r() * 60, 128, 40 + r() * 30, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = cols[1];
    g.shadowColor = cols[1];
    g.shadowBlur = 26;
    g.font = '900 90px system-ui, sans-serif';
    g.fillText(active ? 'ORBIT' : String(laneNumber), 512, 160);
  } else if (m.kind === 'retro') {
    g.fillStyle = cols[3];
    g.fillRect(0, 0, 1024, 256);
    // Sunburst.
    for (let i = 0; i < 18; i++) {
      g.fillStyle = cols[i % 3];
      g.beginPath();
      g.moveTo(512, 300);
      const a0 = Math.PI + (i / 18) * Math.PI;
      const a1 = Math.PI + ((i + 0.5) / 18) * Math.PI;
      g.lineTo(512 + Math.cos(a0) * 700, 300 + Math.sin(a0) * 700);
      g.lineTo(512 + Math.cos(a1) * 700, 300 + Math.sin(a1) * 700);
      g.fill();
    }
    g.fillStyle = cols[3];
    g.font = 'italic 900 96px Georgia, serif';
    g.fillText(active ? 'Starlite' : String(laneNumber), 512, 170);
  } else if (m.kind === 'arena') {
    g.fillStyle = cols[0];
    g.fillRect(0, 0, 1024, 256);
    g.fillStyle = cols[1];
    g.fillRect(0, 0, 1024, 8);
    g.fillRect(0, 248, 1024, 8);
    g.fillStyle = cols[2];
    g.font = '800 64px system-ui, sans-serif';
    g.fillText(active ? 'CHAMPIONSHIP ROUND' : `LANE ${laneNumber}`, 512, 150);
  } else {
    const grad = g.createLinearGradient(0, 0, 1024, 256);
    grad.addColorStop(0, active ? '#1b0b3a' : '#120a22');
    grad.addColorStop(0.5, active ? '#3b0f5c' : '#1d0f33');
    grad.addColorStop(1, active ? '#0b2a4a' : '#0a1626');
    g.fillStyle = grad;
    g.fillRect(0, 0, 1024, 256);
    for (let i = 0; i < 6; i++) {
      g.strokeStyle = cols[i % cols.length];
      g.globalAlpha = active ? 0.7 : 0.35;
      g.lineWidth = 6;
      g.beginPath();
      g.moveTo(-100 + i * 220, 256);
      g.lineTo(100 + i * 220, 0);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.fillStyle = '#ffffff';
    g.font = '900 92px system-ui, sans-serif';
    g.shadowColor = cols[0];
    g.shadowBlur = active ? 24 : 8;
    g.fillText(active ? 'PINACTION26' : `LANE ${laneNumber}`, 512, 160);
  }
  return texture(c);
}

/** The big sign across the back wall. */
export function signTexture(t: CenterTheme): THREE.CanvasTexture {
  const [c, g] = canvas(2048, 256);
  g.fillStyle = t.sign.background;
  g.fillRect(0, 0, 2048, 256);
  g.textAlign = 'center';
  g.font = t.id === 'starlite-72' ? 'italic 900 150px Georgia, serif' : '900 150px system-ui, sans-serif';
  g.fillStyle = t.sign.color;
  if (t.sign.glow !== '#000000') {
    g.shadowColor = t.sign.glow;
    g.shadowBlur = 40;
  }
  g.fillText(t.sign.text, 1024, 185);
  return texture(c);
}

/** An overhead score monitor (a generic scoresheet). */
export function monitorTexture(t: CenterTheme, laneNumber: number): THREE.CanvasTexture {
  const [c, g] = canvas(512, 256);
  g.fillStyle = t.id === 'orbit-cosmic' ? '#0a0222' : '#0c1a3a';
  g.fillRect(0, 0, 512, 256);
  g.strokeStyle = 'rgba(255,255,255,0.5)';
  g.lineWidth = 2;
  for (let row = 0; row < 3; row++) {
    for (let f = 0; f < 10; f++) g.strokeRect(20 + f * 47, 60 + row * 60, 47, 50);
  }
  g.fillStyle = '#ffffff';
  g.font = '700 28px system-ui, sans-serif';
  g.fillText(`LANE ${laneNumber}`, 20, 40);
  g.fillStyle = t.neon[0] ?? '#f9c80e';
  g.fillRect(380, 18, 112, 28);
  return texture(c);
}

/** A ceiling tile pattern with light panels (or plain). */
export function ceilingTexture(t: CenterTheme): THREE.CanvasTexture {
  const [c, g] = canvas(256, 256);
  g.fillStyle = t.ceiling.color;
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(0,0,0,0.25)';
  g.lineWidth = 2;
  for (let i = 0; i <= 256; i += 64) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, 256);
    g.moveTo(0, i);
    g.lineTo(256, i);
    g.stroke();
  }
  return texture(c, [12, 16]);
}
