import { METER_OVERRUN } from '@pinaction/core';
import { game } from '../game/controller';

/**
 * The swing meter. The marker rises (power), turns, and you stop it on the
 * release line. Position runs from -METER_OVERRUN (left) to 1 (right).
 */
export function Meter() {
  const m = game.meter.value;
  const phase = game.phase.value;
  const span = 1 + METER_OVERRUN;
  const toPct = (v: number) => ((v + METER_OVERRUN) / span) * 100;
  const idle = phase === 'aiming';
  return (
    <div class={`meter${idle ? ' idle' : ''}`} aria-label="Swing meter">
      <div class="meter-track">
        <div class="meter-release" style={{ left: `${toPct(0)}%` }} title="Release line" />
        <div class="meter-sweet" style={{ left: `${toPct(-0.03)}%`, width: `${(0.06 / span) * 100}%` }} />
        {m.phase === 'release' || m.phase === 'done' ? (
          <div class="meter-power" style={{ left: `${toPct(0)}%`, width: `${(m.power / span) * 100}%` }} />
        ) : null}
        {!idle && <div class="meter-marker" style={{ left: `${toPct(m.position)}%` }} />}
      </div>
      <div class="meter-labels">
        <span>release</span>
        <span>power →</span>
      </div>
    </div>
  );
}
