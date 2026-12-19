import { getBall, getStyle } from '@pinaction/core';
import type { GameController } from '../game/controller';
import { game } from '../game/controller';
import { bagFor, bowlerFor } from '../game/session';

/** Laydown, target and ball controls (hook comes from the ball and the line). Buttons move left/right on screen whatever the hand. */
export function AimPanel({ ctl }: { ctl: GameController }) {
  const a = game.aim.value;
  const session = ctl.session!;
  const player = session.players[session.currentIndex];
  const bag = bagFor(player);
  // Boards count from the bowler's hand side: for a right-hander moving left means a higher board.
  const left = player.hand === 'right' ? 1 : -1;
  const disabled = game.phase.value !== 'aiming';
  const b = bowlerFor(player);
  const ball = bag[game.bagIndex.value] ?? bag[0];
  return (
    <div class="panel aim">
      <div class="panel-title aim-head">
        <span>
          {player.name} <span class="muted">· {getStyle(player.styleId).name}</span>
          {session.laneNumber ? <span class="muted lane-now"> · Lane {session.laneNumber}</span> : null}
        </span>
        <button class="coach" disabled={disabled || game.coaching.value} onClick={() => ctl.suggestLine()} title="Find my line (C)">
          {game.coaching.value ? 'Reading…' : session.pinsForNextBall().length < 10 ? '🎯 Spare line' : '🎯 Find my line'}
        </button>
      </div>
      <div class="aim-grid">
        <Row label="Stand (laydown)" value={`board ${a.laydownBoard}`} hint="A / D">
          <button disabled={disabled} onClick={() => ctl.adjustAim({ laydownBoard: a.laydownBoard + left })} aria-label="Laydown left">
            ◀
          </button>
          <button disabled={disabled} onClick={() => ctl.adjustAim({ laydownBoard: a.laydownBoard - left })} aria-label="Laydown right">
            ▶
          </button>
        </Row>
        <Row label="Target (arrows)" value={`board ${a.targetBoard}`} hint="← / →">
          <button disabled={disabled} onClick={() => ctl.adjustAim({ targetBoard: a.targetBoard + left * 0.5 })} aria-label="Target left">
            ◀
          </button>
          <button disabled={disabled} onClick={() => ctl.adjustAim({ targetBoard: a.targetBoard - left * 0.5 })} aria-label="Target right">
            ▶
          </button>
        </Row>
      </div>
      <p class="release muted small" title="Your release: change hook with the ball (cover, surface, layout) and your line">
        {player.release ? 'Your release' : 'Release'}: {Math.round(b.revRate)} rpm · tilt {b.axisTilt}° · rotation {b.axisRotationDeg}° ·{' '}
        {getBall(ball.ballId).name}
      </p>
      {bag.length > 1 && (
        <div class="ball-picker" role="group" aria-label="Ball">
          {bag.map((b, i) => (
            <button
              key={i}
              class={i === game.bagIndex.value ? 'on' : ''}
              disabled={disabled}
              onClick={() => ctl.selectBall(i)}
              title={`${getBall(b.ballId).brand} ${getBall(b.ballId).name}`}
            >
              <span class="ball-dot" style={{ background: getBall(b.ballId).colors[0] }} />
              {getBall(b.ballId).name}
            </button>
          ))}
        </div>
      )}
      {game.coach.value && <p class="coach-tip">{game.coach.value}</p>}
    </div>
  );
}

function Row(props: { label: string; value: string; hint: string; children: preact.ComponentChildren }) {
  return (
    <div class="aim-row">
      <div>
        <div class="aim-label">
          {props.label} <kbd>{props.hint}</kbd>
        </div>
        <div class="aim-value">{props.value}</div>
      </div>
      <div class="aim-buttons">{props.children}</div>
    </div>
  );
}
