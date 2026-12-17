import { game } from '../game/controller';

/** Numbers about the last shot, like a lane's ball-tracking display. */
export function ShotInfo() {
  const s = game.lastShot.value;
  if (!s) return null;
  const a = s.analysis;
  const rating = {
    perfect: 'Perfect release',
    good: 'Good release',
    early: 'Early release (left it out)',
    late: 'Late release (pulled it)',
  }[s.release.rating];
  return (
    <div class={`panel shot phase-${game.phase.value}`}>
      <div class="panel-title">Last ball</div>
      <dl>
        <dt>Release</dt>
        <dd class={`rating ${s.release.rating}`}>{rating}</dd>
        <dt>Speed</dt>
        <dd>
          {a.launchSpeedMph.toFixed(1)} → {a.impactSpeedMph.toFixed(1)} mph
        </dd>
        <dt>Revs</dt>
        <dd>{Math.round(a.revRpm)} rpm</dd>
        <dt>At arrows</dt>
        <dd>board {a.boardAtArrows.toFixed(1)}</dd>
        <dt>Track flare</dt>
        <dd>{a.flareIn != null ? `${a.flareIn.toFixed(1)} in` : '—'}</dd>
        <dt>Breakpoint</dt>
        <dd>
          board {a.breakpointBoard.toFixed(1)} @ {a.breakpointFt.toFixed(0)} ft
        </dd>
        <dt>At pins</dt>
        <dd>{a.gutter ? 'gutter' : `board ${a.boardAtPins.toFixed(1)}`}</dd>
        <dt>Entry angle</dt>
        <dd>{a.gutter ? '—' : `${a.entryAngleDeg.toFixed(1)}°`}</dd>
      </dl>
    </div>
  );
}
