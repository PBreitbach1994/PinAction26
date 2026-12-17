import { maxChallengeScore } from '@pinaction/core';
import { challengeState } from '../game/session';

/** The challenge's progress: one box per ball, with points. */
export function ChallengeBoard() {
  const c = challengeState.value;
  if (!c) return null;
  const total = c.perBall.reduce((a, b) => a + b, 0);
  return (
    <div class="scoreboard challenge-board" aria-label="Challenge">
      <div class="score-row active">
        <div class="score-name">{c.def.name}</div>
        {Array.from({ length: c.def.balls }, (_, i) => (
          <div class={`frame${i === c.ball ? ' current' : ''}`} key={i}>
            <div class="frame-no">{i + 1}</div>
            <div class="frame-total">{i < c.perBall.length ? (c.perBall[i] ? `+${c.perBall[i]}` : '·') : ''}</div>
          </div>
        ))}
        <div class="score-total">
          <div class="total">{total}</div>
          <div class="max">of {maxChallengeScore(c.def)}</div>
        </div>
      </div>
    </div>
  );
}

export function ChallengeResults({ onAgain, onMenu }: { onAgain: () => void; onMenu: () => void }) {
  const c = challengeState.value;
  if (!c?.result) return null;
  const r = c.result;
  const gold = r.score >= c.def.gold;
  return (
    <div class="results-overlay">
      <div class="results">
        <h2>{gold ? '🥇 Gold!' : 'Challenge complete'}</h2>
        <p class="big-num">
          {r.score} <span class="muted small">/ {r.max}</span>
        </p>
        <p class="muted">{c.def.name}</p>
        {r.saved && (
          <p class={r.saved.newBest ? 'ok' : 'muted'}>{r.saved.newBest ? 'New personal best!' : `Your best is ${r.saved.previousBest}.`}</p>
        )}
        {r.error && <p class="error">Not saved: {r.error}</p>}
        <div class="setup-actions">
          <button onClick={onMenu}>Challenges</button>
          <button class="primary big" onClick={onAgain}>
            Try again
          </button>
        </div>
      </div>
    </div>
  );
}
