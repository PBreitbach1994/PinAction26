import { useEffect, useRef, useState } from 'preact/hooks';
import * as THREE from 'three';
import {
  JERSEY_COLOURS,
  JERSEY_PATTERNS,
  PATTERN_NAMES,
  parseFootwear,
  parseLook,
  SHOES,
  SKIN_TONES,
  type BowlerLook,
} from '@pinaction/core';
import { account } from '../net/account';
import { api } from '../net/api';
import { BowlerFigure } from '../render/bowler';
import { settings, updateSettings } from '../settings';
import { navigate } from './nav';

/** Dress your bowler: jersey, number and name on the back, trousers, shoes, skin tone. */
export function LookEditor() {
  const look = settings.value.look;
  const [status, setStatus] = useState<string | null>(null);
  const set = (patch: Partial<BowlerLook>) => updateSettings({ look: parseLook({ ...look, ...patch }) });
  const done = async () => {
    const a = account.value;
    if (a.status === 'signed-in') {
      try {
        const user = await api.updateMe({ preferences: { ...a.user.preferences, look } });
        account.value = { status: 'signed-in', user };
      } catch (e) {
        setStatus(`Saved on this device; your account couldn't be updated (${(e as Error).message}).`);
        return;
      }
    }
    navigate('menu');
  };
  return (
    <div class="screen look-editor">
      <h2>My bowler</h2>
      <LookPreview look={look} />
      <h3>Jersey</h3>
      <div class="chips" role="radiogroup" aria-label="Jersey style">
        {JERSEY_PATTERNS.map((p) => (
          <button
            key={p}
            role="radio"
            aria-checked={look.pattern === p}
            class={look.pattern === p ? 'on' : ''}
            onClick={() => set({ pattern: p })}
          >
            {PATTERN_NAMES[p]}
          </button>
        ))}
      </div>
      <ColourRow label="Main colour" value={look.jersey} onChange={(jersey) => set({ jersey })} swatches={JERSEY_COLOURS} />
      <ColourRow label="Second colour" value={look.accent} onChange={(accent) => set({ accent })} swatches={JERSEY_COLOURS} />
      <div class="look-back">
        <label>
          Name on the back
          <input
            value={look.backName}
            maxLength={12}
            placeholder="(none)"
            onInput={(e) => set({ backName: e.currentTarget.value })}
            aria-label="Name on the back"
          />
        </label>
        <label>
          Number
          <input
            type="number"
            min={0}
            max={99}
            value={look.number ?? ''}
            placeholder="(none)"
            onInput={(e) => set({ number: e.currentTarget.value === '' ? null : Number(e.currentTarget.value) })}
            aria-label="Number on the back"
          />
        </label>
      </div>
      <h3>Shoes (play and online)</h3>
      <label>
        <select
          aria-label="Shoes"
          value={settings.value.footwear.shoeId}
          onChange={(e) => updateSettings({ footwear: parseFootwear({ shoeId: e.currentTarget.value }) })}
        >
          {SHOES.map((x) => (
            <option value={x.id} key={x.id}>
              {x.brand} {x.name}
              {x.interchangeable ? ' (interchangeable soles and heels)' : ''}
            </option>
          ))}
        </select>
      </label>
      <p class="muted small">Change soles and heels in the game to suit the approaches. In your career you buy shoes in the pro shop.</p>
      <h3>Everything else</h3>
      <ColourRow
        label="Trousers"
        value={look.pants}
        onChange={(pants) => set({ pants })}
        swatches={['#1d2233', '#111111', '#3d3d3d', '#6b4f2a', '#c8b99a', '#f2f2f2']}
      />
      <ColourRow
        label="Shoes"
        value={look.shoes}
        onChange={(shoes) => set({ shoes })}
        swatches={['#f2f2f2', '#111111', '#7a3b12', '#ef233c', '#3a86ff']}
      />
      <ColourRow label="Skin tone" value={look.skin} onChange={(skin) => set({ skin })} swatches={SKIN_TONES} />
      <p class="muted small">
        {account.value.status === 'signed-in'
          ? 'Your look is kept with your account, and other bowlers see it in live games.'
          : 'Your look is kept on this device.'}
      </p>
      {status && <p class="error">{status}</p>}
      <button class="primary" onClick={() => void done()}>
        Done
      </button>
    </div>
  );
}

function ColourRow({
  label,
  value,
  onChange,
  swatches,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  swatches: string[];
}) {
  return (
    <div class="colour-row">
      <span class="colour-label">{label}</span>
      <div class="swatches">
        {swatches.map((c) => (
          <button
            key={c}
            class={`swatch${c.toLowerCase() === value ? ' on' : ''}`}
            style={{ background: c }}
            aria-label={`${label} ${c}`}
            onClick={() => onChange(c)}
          />
        ))}
        <input type="color" value={value} aria-label={`${label}: any colour`} onInput={(e) => onChange(e.currentTarget.value)} />
      </div>
    </div>
  );
}

/** The bowler, turning slowly so you see the front and the back. */
function LookPreview({ look }: { look: BowlerLook }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const figure = useRef<BowlerFigure | null>(null);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: el, antialias: true, alpha: true });
    } catch {
      return; // No WebGL here: the editor still works without the preview.
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight('#ffffff', '#30305a', 1.4));
    const sun = new THREE.DirectionalLight('#ffffff', 1.6);
    sun.position.set(1.5, 3, 2.5);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 20);
    camera.position.set(0, 1.15, 2.9);
    camera.lookAt(0, 0.9, 0);
    const b = new BowlerFigure();
    b.stance(0.24, 'right');
    b.group.position.set(0, 0, 0);
    figure.current = b;
    const turn = new THREE.Group();
    turn.add(b.group);
    scene.add(turn);
    let frame = 0;
    let t = 0;
    const draw = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (el.width !== Math.round(w * renderer.getPixelRatio())) {
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      }
      t += 1 / 60;
      // Start facing away (the back, with the number), then turn round.
      turn.rotation.y = Math.sin(t * 0.6) * Math.PI * 0.9;
      b.group.position.set(0, 0, 0);
      renderer.render(scene, camera);
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      renderer.dispose();
      figure.current = null;
    };
  }, []);
  useEffect(() => figure.current?.setLook(look), [look]);
  return <canvas ref={canvas} class="look-preview" aria-label="Your bowler" />;
}
