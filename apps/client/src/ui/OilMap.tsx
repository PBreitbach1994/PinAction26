import { useEffect, useRef } from 'preact/hooks';
import { ARROW_BOARDS, BOARDS, createOilGrid, FEET, type LaneTraffic, type OilGrid } from '@pinaction/core';

/**
 * A top-down map of the oil on each lane: boards across (right gutter on the
 * right, as the bowler sees it), feet down the lane (foul line at the bottom).
 * Bright = the oil as it was put down; darker = worn away (the ball's track
 * dries out); warmer = more oil than the pattern had (carry-down).
 */
export function OilMap({
  lanes,
  version,
  traffic,
  onClose,
}: {
  lanes: { label: string; grid: OilGrid }[];
  version: number;
  /** Other bowlers on the pair (events). */
  traffic?: LaneTraffic;
  onClose: () => void;
}) {
  return (
    <div class="oil-map-panel" role="dialog" aria-label="Oil map">
      <div class="oil-map-head">
        <b>Oil map</b>
        <button onClick={onClose} aria-label="Close oil map">
          ✕
        </button>
      </div>
      <div class="oil-maps">
        {lanes.map((l) => (
          <figure key={l.label}>
            <LaneOil grid={l.grid} version={version} />
            <figcaption>{l.label}</figcaption>
          </figure>
        ))}
      </div>
      {traffic && (
        <p class="small lane-traffic">
          {traffic.bowlers} bowlers on this pair.{' '}
          {traffic.gamesBefore
            ? `${traffic.gamesBefore} game${traffic.gamesBefore > 1 ? 's' : ''} bowled on this oil before yours.`
            : 'Freshly oiled before this game.'}{' '}
          The others bowl each frame after you.
        </p>
      )}
      <p class="muted small">
        Bright: oil as the pattern laid it. Dark: worn away by the balls. Orange: oil carried down past where it was. Arrows at 15 ft, pins
        at the top.
      </p>
    </div>
  );
}

const SCALE_X = 6; // pixels per board
const SCALE_Y = 4; // pixels per foot

/** `version` changes after every ball (the oil is updated in place). */
function LaneOil({ grid, version }: { grid: OilGrid; version: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    const fresh = createOilGrid(grid.def);
    const max = Math.max(0.01, ...fresh.units.map((r) => Math.max(...r)));
    g.fillStyle = '#0b0d17';
    g.fillRect(0, 0, c.width, c.height);
    for (let f = 0; f < FEET; f++) {
      for (let b = 0; b < BOARDS; b++) {
        const now = grid.units[f][b];
        const was = fresh.units[f][b];
        const y = c.height - (f + 1) * SCALE_Y;
        // Board 1 is the right-hand edge for a right-hander.
        const x = c.width - (b + 1) * SCALE_X;
        if (now > was + 0.005) {
          // Carry-down: oil where there was less.
          const t = Math.min(1, (now - was) / (0.25 * max));
          g.fillStyle = `rgba(255, 140, 40, ${0.25 + 0.75 * t})`;
        } else {
          const t = now / max;
          g.fillStyle = `rgba(45, 226, 230, ${0.08 + 0.92 * t})`;
        }
        g.fillRect(x, y, SCALE_X, SCALE_Y);
        // Worn areas, made easy to see: even a few balls' track shows.
        if (was > 0.01 && now < was) {
          g.fillStyle = `rgba(20, 8, 40, ${Math.min(0.85, ((was - now) / was) * 6)})`;
          g.fillRect(x, y, SCALE_X, SCALE_Y);
        }
      }
    }
    // Arrows (15 ft) and the pattern end.
    g.fillStyle = 'rgba(255,255,255,0.8)';
    for (const b of ARROW_BOARDS) g.fillRect(c.width - b * SCALE_X + 1, c.height - 15 * SCALE_Y - 2, SCALE_X - 2, 4);
    if (grid.def.length) {
      g.strokeStyle = 'rgba(255,255,255,0.35)';
      g.setLineDash([4, 4]);
      g.beginPath();
      g.moveTo(0, c.height - grid.def.length * SCALE_Y);
      g.lineTo(c.width, c.height - grid.def.length * SCALE_Y);
      g.stroke();
    }
  }, [grid, version]);
  return <canvas ref={ref} width={BOARDS * SCALE_X} height={FEET * SCALE_Y} class="oil-map" />;
}
