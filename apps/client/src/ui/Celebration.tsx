import { useEffect, useRef } from 'preact/hooks';
import { game } from '../game/controller';

/** Big animated headline and confetti for strikes, spares and the rest. */
export function Celebration() {
  const c = game.celebration.value;
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!c || c.intensity < 0.5 || !canvas.current) return;
    return confetti(canvas.current, Math.round(80 + c.intensity * 160));
  }, [c?.id]);

  if (!c || game.phase.value !== 'result') return null;
  return (
    <div class="celebration" key={c.id}>
      <canvas ref={canvas} class="confetti" />
      <div class={`celebration-title ${c.tone}`}>{c.title}</div>
      {c.subtitle && <div class="celebration-sub">{c.subtitle}</div>}
    </div>
  );
}

/** Simple confetti burst. Returns a cleanup function. */
function confetti(canvas: HTMLCanvasElement, count: number): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  const w = (canvas.width = canvas.clientWidth);
  const h = (canvas.height = canvas.clientHeight);
  const colors = ['#ff3d7f', '#2de2e6', '#f9c80e', '#ffffff', '#9b5de5'];
  const parts = Array.from({ length: count }, () => ({
    x: w / 2 + (Math.random() - 0.5) * w * 0.3,
    y: h * 0.45,
    vx: (Math.random() - 0.5) * 14,
    vy: -6 - Math.random() * 12,
    r: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.4,
    size: 5 + Math.random() * 7,
    color: colors[(Math.random() * colors.length) | 0],
  }));
  let raf = 0;
  const tick = () => {
    ctx.clearRect(0, 0, w, h);
    let alive = 0;
    for (const p of parts) {
      p.vy += 0.35;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      if (p.y > h + 20) continue;
      alive++;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.r);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    }
    if (alive) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}
