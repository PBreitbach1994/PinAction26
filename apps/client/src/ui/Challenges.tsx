import { useEffect, useState } from 'preact/hooks';
import { CHALLENGES, dailyChallenge, getOilPattern, maxChallengeScore, type ChallengeDef } from '@pinaction/core';
import { account } from '../net/account';
import { api } from '../net/api';
import { navigate } from './nav';

const KIND: Record<ChallengeDef['kind'], string> = { spares: 'Spares', exact: 'Control', strikes: 'Strikes' };

/** Today's date in the player's time zone, as YYYY-MM-DD. */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function Challenges({ onPlay }: { onPlay: (def: ChallengeDef) => void }) {
  const signedIn = account.value.status === 'signed-in';
  const [bests, setBests] = useState<Record<string, number>>({});
  const [board, setBoard] = useState<{ id: string; rows: { name: string; score: number }[] } | null>(null);
  const daily = dailyChallenge(today());

  useEffect(() => {
    if (signedIn) api.challengeBests().then(setBests, () => {});
  }, [signedIn]);

  const showBoard = async (id: string) => {
    if (board?.id === id) return setBoard(null);
    try {
      setBoard({ id, rows: await api.leaderboard(id) });
    } catch {
      setBoard({ id, rows: [] });
    }
  };

  const card = (c: ChallengeDef, label?: string) => (
    <li class="challenge-card" key={c.id}>
      <div class="challenge-head">
        <div>
          {label && <div class="badge">{label}</div>}
          <div class="ball-name">{c.name}</div>
          <div class="muted small">
            {KIND[c.kind]} · {c.balls} balls · {getOilPattern(c.patternId).name}
          </div>
        </div>
        <div class="challenge-best">
          {bests[c.id] != null ? (
            <>
              <div class="stat-value">{bests[c.id]}</div>
              <div class="muted small">best of {maxChallengeScore(c)}</div>
            </>
          ) : (
            <div class="muted small">gold: {c.gold}</div>
          )}
        </div>
      </div>
      <p class="small">{c.description}</p>
      <div class="challenge-actions">
        <button class="primary" onClick={() => onPlay(c)}>
          Play
        </button>
        {signedIn && <button onClick={() => showBoard(c.id)}>{board?.id === c.id ? 'Hide leaderboard' : 'Leaderboard'}</button>}
      </div>
      {board?.id === c.id && (
        <ol class="leaderboard">
          {board.rows.length === 0 && <li class="muted">No scores yet. Be the first!</li>}
          {board.rows.map((r, i) => (
            <li key={i}>
              <span>{r.name}</span>
              <b>{r.score}</b>
            </li>
          ))}
        </ol>
      )}
    </li>
  );

  return (
    <div class="screen challenges">
      <h2>Challenges</h2>
      {!signedIn && <p class="muted">Sign in to save your best scores and see leaderboards.</p>}
      <ul class="challenge-list">
        {card(daily, 'Today')}
        {CHALLENGES.map((c) => card(c))}
      </ul>
      <button onClick={() => navigate('menu')}>Back</button>
    </div>
  );
}
