import { getBall, getShoe, getStyle } from '@pinaction/core';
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
          {session.laneNumber ? <span class="muted lane-now"> · {laneName(ctl)}</span> : null}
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
      <Footing ctl={ctl} disabled={disabled} />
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

/** Today's approaches and the slide-foot setup: switch soles and heels between shots. */
function Footing({ ctl, disabled }: { ctl: GameController; disabled: boolean }) {
  const f = game.footing.value;
  const session = ctl.session;
  if (!f || !session) return null;
  const player = session.players[session.currentIndex];
  const shoe = getShoe(f.footwear.shoeId);
  const parts = ctl.shoePartsOf(player);
  const soles = shoe.soles.filter((x) => parts.soleIds.includes(x.id));
  const heels = shoe.heels.filter((x) => parts.heelIds.includes(x.id));
  const tone = f.work.feel === 'smooth' ? 'ok' : f.work.feel.startsWith('a little') ? 'warn-soft' : 'warn';
  return (
    <div class="footing">
      <div class="small">
        Approaches: <b>{f.approach.label}</b> · {shoe.brand} {shoe.name} · <span class={`feel ${tone}`}>slide: {f.work.feel}</span>
      </div>
      {(soles.length > 1 || heels.length > 1) && (
        <div class="footing-parts">
          <select
            aria-label="Slide sole"
            disabled={disabled}
            value={f.footwear.soleId}
            onChange={(e) => ctl.setFootwear({ soleId: e.currentTarget.value })}
          >
            {soles.map((x) => (
              <option value={x.id} key={x.id}>
                Sole {x.name} ({x.slide})
              </option>
            ))}
          </select>
          <select
            aria-label="Heel"
            disabled={disabled}
            value={f.footwear.heelId}
            onChange={(e) => ctl.setFootwear({ heelId: e.currentTarget.value })}
          >
            {heels.map((x) => (
              <option value={x.id} key={x.id}>
                Heel {x.name}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}

/** "Left lane 15" on a pair, "Lane 15" on a single lane. */
function laneName(ctl: GameController): string {
  const n = ctl.session?.laneNumber;
  return ctl.match?.pair ? `${ctl.match.laneIndex() ? 'Right' : 'Left'} lane ${n}` : `Lane ${n}`;
}
