import {
  frameMarks,
  frameTotals,
  currentFrameIndex,
  maxPossibleScore,
  scoreThrough,
  totalScore,
  type Match,
  type PlayerGame,
} from '@pinaction/core';
import type { ComponentChildren } from 'preact';

/** Classic bowling scoresheet: one row per player, ten frames, running totals. */
export function Scoreboard({ match, children }: { match: Match; children?: ComponentChildren }) {
  return (
    <div class="scoreboard" role="table" aria-label="Scores">
      {match.players.map((p, pi) => (
        <ScoreRow key={pi} name={p.setup.name} game={p.game} state={pi === match.current && !match.isOver ? 'active' : undefined} />
      ))}
      {children}
    </div>
  );
}

/** One bowler's line. `rival`: an opponent's game shown beside yours, as far as you have bowled. */
export function ScoreRow({ name, game, state }: { name: string; game: PlayerGame; state?: 'active' | 'rival' }) {
  const totals = frameTotals(game);
  const active = state === 'active';
  const cur = currentFrameIndex(game);
  return (
    <div class={`score-row${state ? ` ${state}` : ''}`} role="row">
      <div class="score-name" role="rowheader">
        {name}
      </div>
      {Array.from({ length: 10 }, (_, f) => {
        const marks = frameMarks(game, f);
        const boxes = f === 9 ? 3 : 2;
        return (
          <div class={`frame${f === cur && active ? ' current' : ''}`} role="cell" key={f}>
            <div class="frame-no">{f + 1}</div>
            <div class="balls">
              {Array.from({ length: boxes }, (_, b) => {
                // Strikes in frames 1-9 go in the right-hand box.
                const m = f < 9 && marks[0]?.text === 'X' ? (b === 1 ? marks[0] : undefined) : marks[b];
                return (
                  <span class={`ball${m?.split ? ' split' : ''}${m?.text === 'X' ? ' x' : ''}`} key={b}>
                    {m?.text ?? ''}
                  </span>
                );
              })}
            </div>
            <div class="frame-total">{totals[f] ?? ''}</div>
          </div>
        );
      })}
      <div class="score-total" role="cell">
        <div class="total">{state === 'rival' ? scoreThrough(game) : totalScore(game)}</div>
        {state === 'rival' ? (
          <div class="max">so far</div>
        ) : (
          <div class="max" title="Highest score still possible">
            max {maxPossibleScore(game)}
          </div>
        )}
      </div>
    </div>
  );
}
