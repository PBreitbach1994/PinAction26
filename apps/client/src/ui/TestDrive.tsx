import { useEffect, useRef, useState } from 'preact/hooks';
import { BOARDS, getBall, getOilPattern, OIL_PATTERNS, xToBoard, createOilGrid, FEET, FT, type TestDriveResult } from '@pinaction/core';
import { controllerRef } from '../game/controller';
import { onlineBowler } from '../net/onlineBowler';
import { settings } from '../settings';

/**
 * The pro shop's test drive: you (your release, or your style's numbers)
 * throw each chosen ball from your usual stance, each on the line that takes
 * it to the pocket, on a fresh pattern. The paths are drawn top-down.
 */
export function TestDrive({ ballIds, onClose, onRemove }: { ballIds: string[]; onClose: () => void; onRemove: (id: string) => void }) {
  const [patternId, setPatternId] = useState(settings.value.patternId);
  const [results, setResults] = useState<TestDriveResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const me = onlineBowler();
  useEffect(() => {
    const ctl = controllerRef.current;
    if (!ctl || !ballIds.length) return;
    setBusy(true);
    setError(null);
    void ctl
      .testDrive(
        me,
        ballIds.map((ballId) => ({ ballId })),
        patternId,
      )
      .then((r) => {
        setBusy(false);
        if (r.results) setResults(r.results);
        else setError(r.error ?? 'The test drive did not run.');
      });
  }, [ballIds.join(), patternId]);
  return (
    <section class="test-drive" aria-label="Test drive">
      <div class="oil-map-head">
        <h3>Test drive</h3>
        <button onClick={onClose} aria-label="Close test drive">
          ✕
        </button>
      </div>
      <p class="muted small">
        You ({me.release ? 'your numbers' : 'your style'}, {me.hand}-handed) throw each ball from the same spot at a normal shot, each on
        the line that takes it to the pocket.
      </p>
      <label>
        Oil
        <select value={patternId} onChange={(e) => setPatternId(e.currentTarget.value)} aria-label="Test drive oil pattern">
          {OIL_PATTERNS.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {busy && <p class="muted">Throwing…</p>}
      {error && <p class="error">{error}</p>}
      {results && !busy && (
        <div class="test-drive-body">
          <Paths results={results} patternId={patternId} />
          <table class="league-table test-drive-table">
            <thead>
              <tr>
                <th>Ball</th>
                <th>Aim</th>
                <th>Breakpoint</th>
                <th>Entry</th>
                <th>Flare</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {results.map((r) => {
                const b = getBall(r.ballId);
                return (
                  <tr key={r.ballId}>
                    <td>
                      <span class="ball-dot" style={{ background: b.colors[0] }} /> {b.name}
                    </td>
                    <td>{r.reachesPocket ? `board ${r.targetBoard.toFixed(1)}` : 'no pocket line'}</td>
                    <td>
                      {r.analysis.breakpointBoard.toFixed(0)} @ {r.analysis.breakpointFt.toFixed(0)} ft
                    </td>
                    <td>{r.analysis.entryAngleDeg.toFixed(1)}°</td>
                    <td>{r.analysis.flareIn.toFixed(1)}"</td>
                    <td>
                      <button class="link" onClick={() => onRemove(r.ballId)} aria-label={`Remove ${b.name}`}>
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const SX = 6;
const SY = 4;

/** The lane top-down (foul line at the bottom), with the oil faintly, and each ball's path in its colour. */
function Paths({ results, patternId }: { results: TestDriveResult[]; patternId: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    const oil = createOilGrid(getOilPattern(patternId));
    const max = Math.max(0.01, ...oil.units.map((r) => Math.max(...r)));
    g.fillStyle = '#1b1510';
    g.fillRect(0, 0, c.width, c.height);
    for (let f = 0; f < FEET; f++)
      for (let b = 0; b < BOARDS; b++) {
        g.fillStyle = `rgba(45, 226, 230, ${0.04 + 0.3 * (oil.units[f][b] / max)})`;
        g.fillRect(c.width - (b + 1) * SX, c.height - (f + 1) * SY, SX, SY);
      }
    const toPx = (p: { x: number; z: number }) => ({ x: c.width - xToBoard(p.x) * SX, y: c.height - (-p.z / FT) * SY });
    for (const r of results) {
      g.strokeStyle = getBall(r.ballId).colors[0];
      g.lineWidth = 2.5;
      g.beginPath();
      r.path.forEach((p, i) => {
        const q = toPx(p);
        if (i === 0) g.moveTo(q.x, q.y);
        else g.lineTo(q.x, q.y);
      });
      g.stroke();
    }
  }, [results, patternId]);
  return <canvas ref={ref} width={BOARDS * SX} height={FEET * SY} class="oil-map test-drive-lane" />;
}
