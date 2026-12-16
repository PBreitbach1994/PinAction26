import * as THREE from 'three';
import {
  ARROW_BOARDS,
  ARROWS_DISTANCE,
  BOARDS,
  FOUL_TO_HEADPIN,
  GUIDE_DOT_BOARDS,
  GUIDE_DOTS_DISTANCE,
  PIN_DECK_END_Z,
} from '@pinaction/core';
import type { BallSpec } from '@pinaction/core';

/** Small deterministic PRNG so textures look the same every load. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function canvasTexture(canvas: HTMLCanvasElement, srgb = true) {
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Total textured lane length: foul line to the end of the pin deck. */
export const LANE_TEX_LENGTH = -PIN_DECK_END_Z;

/**
 * Lane surface: maple boards up front, pine in the middle, maple pin deck,
 * with the arrows, guide dots, range finders and pin spots.
 */
export function laneTexture(): THREE.CanvasTexture {
  // Drawn with the foul line at canvas y = 0; the caller sets flipY = false so
  // that end lands nearest the bowler.
  const pxPerBoard = 12;
  const W = BOARDS * pxPerBoard;
  const H = 4096;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const rand = rng(26);
  const toY = (distFromFoul: number) => (distFromFoul / LANE_TEX_LENGTH) * H;

  for (let b = 0; b < BOARDS; b++) {
    const x = b * pxPerBoard;
    const tone = 0.88 + rand() * 0.12;
    // Pine section (darker, more grain) between ~16 ft and the deck.
    for (let y = 0; y < H; y += 4) {
      const ft = (y / H) * (LANE_TEX_LENGTH / 0.3048);
      const pine = ft > 16 && ft < 59.5;
      const base = pine ? [205, 160, 108] : [226, 190, 140];
      const grain = Math.sin(y * 0.05 + b * 7.3) * 6 + Math.sin(y * 0.013 + b) * 8;
      const r = (base[0] + grain) * tone;
      const gg = (base[1] + grain * 0.8) * tone;
      const bb = (base[2] + grain * 0.6) * tone;
      g.fillStyle = `rgb(${r | 0},${gg | 0},${bb | 0})`;
      g.fillRect(x, y, pxPerBoard, 4);
    }
    g.fillStyle = 'rgba(70,40,20,0.35)';
    g.fillRect(x, 0, 1, H);
  }
  // Foul line.
  g.fillStyle = '#1a1a1a';
  g.fillRect(0, 0, W, 6);
  // Guide dots at 7 ft.
  g.fillStyle = '#2b1a10';
  for (const b of GUIDE_DOT_BOARDS) {
    g.beginPath();
    g.arc(W - (b - 0.5) * pxPerBoard, toY(GUIDE_DOTS_DISTANCE), 3.2, 0, Math.PI * 2);
    g.fill();
  }
  // Arrows at 12-16 ft: the arrow head points down-lane.
  for (const b of ARROW_BOARDS) {
    const cx = W - (b - 0.5) * pxPerBoard;
    const offset = Math.abs(b - 20) / 5; // outer arrows sit closer to the foul line
    const tip = toY(ARROWS_DISTANCE + 0.3048 * (1 - offset * 0.33));
    const tail = tip - toY(0.6);
    g.fillStyle = '#20120a';
    g.beginPath();
    g.moveTo(cx, tip);
    g.lineTo(cx - 5, tail);
    g.lineTo(cx + 5, tail);
    g.closePath();
    g.fill();
  }
  // Range finders (two pairs of thin lines at 34-43 ft).
  g.fillStyle = 'rgba(30,18,10,0.85)';
  for (const b of [10, 30]) {
    const cx = W - (b - 0.5) * pxPerBoard;
    g.fillRect(cx - 1, toY(34 * 0.3048), 2, toY(9 * 0.3048));
  }
  // Pin spots.
  const spotsTop = toY(FOUL_TO_HEADPIN);
  g.fillStyle = 'rgba(40,20,10,0.6)';
  const row = 12 * Math.sin(Math.PI / 3) * 0.0254;
  for (let r = 0; r < 4; r++) {
    for (let i = 0; i <= r; i++) {
      const xIn = (i - r / 2) * 12;
      const cx = W / 2 + (xIn * 0.0254 * W) / (BOARDS * (41.5 / 39) * 0.0254);
      g.beginPath();
      g.arc(cx, spotsTop + toY(r * row), 4, 0, Math.PI * 2);
      g.fill();
    }
  }
  return canvasTexture(c);
}

/** Approach: light maple with the stance dots. */
export function approachTexture(): THREE.CanvasTexture {
  const pxPerBoard = 10;
  const W = BOARDS * pxPerBoard;
  const H = 1024;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const rand = rng(7);
  for (let b = 0; b < BOARDS; b++) {
    const tone = 0.9 + rand() * 0.1;
    g.fillStyle = `rgb(${(232 * tone) | 0},${(204 * tone) | 0},${(160 * tone) | 0})`;
    g.fillRect(b * pxPerBoard, 0, pxPerBoard, H);
    g.fillStyle = 'rgba(80,50,30,0.25)';
    g.fillRect(b * pxPerBoard, 0, 1, H);
  }
  g.fillStyle = '#3a2516';
  for (const distFt of [2, 12, 15]) {
    for (const b of [3, 5, 8, 11, 14, 20, 26, 29, 32, 35, 37]) {
      g.beginPath();
      g.arc(W - (b - 0.5) * pxPerBoard, (distFt / 15) * H, 3, 0, Math.PI * 2);
      g.fill();
    }
  }
  return canvasTexture(c);
}

/** White pin with the two red neck stripes. v runs from base (0) to top (1). */
export function pinTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f7f5f0';
  g.fillRect(0, 0, 64, 512);
  const atHeight = (inches: number) => 512 - (inches / 15) * 512; // canvas y is flipped vs. v
  g.fillStyle = '#c4161c';
  g.fillRect(0, atHeight(10.6), 64, (0.38 / 15) * 512);
  g.fillRect(0, atHeight(9.95), 64, (0.38 / 15) * 512);
  return canvasTexture(c);
}

/** Ball shell: a swirled reactive-resin look in the ball's colours, with finger holes and a logo dot. */
export function ballTexture(ball: BallSpec): THREE.CanvasTexture {
  const W = 512;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const [a, b, d] = ball.colors;
  const rand = rng(ball.id.split('').reduce((s, ch) => s * 31 + ch.charCodeAt(0), 7));
  g.fillStyle = a;
  g.fillRect(0, 0, W, H);
  const swirls = ball.coverstock === 'plastic' ? 30 : 140;
  for (let i = 0; i < swirls; i++) {
    g.strokeStyle = [b, d, a][i % 3];
    g.globalAlpha = 0.25 + rand() * 0.45;
    g.lineWidth = 4 + rand() * 18;
    g.beginPath();
    let x = rand() * W;
    let y = rand() * H;
    g.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      x += (rand() - 0.5) * 140;
      y += (rand() - 0.5) * 70;
      g.quadraticCurveTo(x + (rand() - 0.5) * 80, y + (rand() - 0.5) * 80, x, y);
    }
    g.stroke();
  }
  g.globalAlpha = 1;
  // Finger and thumb holes, near the top of the ball so they show while it rolls.
  g.fillStyle = '#050505';
  const holes: [number, number, number][] = [
    [W * 0.25 - 14, H * 0.28, 9],
    [W * 0.25 + 14, H * 0.28, 9],
    [W * 0.25, H * 0.42, 12],
  ];
  for (const [x, y, r] of holes) {
    g.beginPath();
    g.ellipse(x, y, r, r * 1.1, 0, 0, Math.PI * 2);
    g.fill();
  }
  // Logo / pin marker on the other side, useful for seeing the ball turn.
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(W * 0.75, H * 0.5, 7, 0, Math.PI * 2);
  g.fill();
  g.font = 'bold 20px system-ui, sans-serif';
  g.textAlign = 'center';
  g.fillText(ball.name.toUpperCase().slice(0, 18), W * 0.75, H * 0.5 + 34);
  return canvasTexture(c);
}

/** The masking unit above the pit. */
export function maskingTexture(laneNumber: number, active: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 1024, 256);
  grad.addColorStop(0, active ? '#1b0b3a' : '#120a22');
  grad.addColorStop(0.5, active ? '#3b0f5c' : '#1d0f33');
  grad.addColorStop(1, active ? '#0b2a4a' : '#0a1626');
  g.fillStyle = grad;
  g.fillRect(0, 0, 1024, 256);
  // Neon stripes.
  for (let i = 0; i < 6; i++) {
    g.strokeStyle = ['#ff3d7f', '#2de2e6', '#f9c80e'][i % 3];
    g.globalAlpha = active ? 0.7 : 0.35;
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(-100 + i * 220, 256);
    g.lineTo(100 + i * 220, 0);
    g.stroke();
  }
  g.globalAlpha = 1;
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.font = '900 92px system-ui, sans-serif';
  g.shadowColor = '#ff3d7f';
  g.shadowBlur = active ? 24 : 8;
  g.fillText(active ? 'PINACTION26' : `LANE ${laneNumber}`, 512, 160);
  return canvasTexture(c);
}
