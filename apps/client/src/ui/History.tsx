import { useEffect, useState } from 'preact/hooks';
import { getOilPattern, Match } from '@pinaction/core';
import { api, type GameDetail, type GameSummary } from '../net/api';
import { loadLocalGame } from '../net/localGame';
import { navigate } from './nav';
import { Scoreboard } from './Scoreboard';

const STATUS: Record<GameSummary['status'], string> = { in_progress: 'In progress', complete: 'Finished', abandoned: 'Abandoned' };

export function History({ onContinue, onWatch }: { onContinue: (g: GameDetail) => void; onWatch: (gameId: string) => void }) {
  const [games, setGames] = useState<GameSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ detail: GameDetail; match: Match } | null>(null);

  useEffect(() => {
    api.games().then(setGames, (e: Error) => setError(e.message));
  }, []);

  const view = async (id: string) => {
    try {
      const detail = await api.game(id);
      setOpen({ detail, match: Match.restore(detail.players, detail.patternId, detail.rolls) });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const playingHere = loadLocalGame();

  return (
    <div class="screen history">
      <h2>History</h2>
      {error && <p class="error">{error}</p>}
      {!games && !error && <p class="muted">Loading…</p>}
      {games?.length === 0 && <p class="muted">No games yet. Every game you bowl while signed in shows up here.</p>}
      {open && (
        <div class="history-detail">
          <div class="history-head">
            <b>{new Date(open.detail.createdAt).toLocaleString()}</b> · {getOilPattern(open.detail.patternId).name} ·{' '}
            {STATUS[open.detail.status]}
          </div>
          <Scoreboard match={open.match} />
          <div class="setup-actions">
            <button onClick={() => setOpen(null)}>Close</button>
            {open.detail.rolls.length > 0 && (
              <>
                <button class="primary" onClick={() => onWatch(open.detail.id)}>
                  ▶ Watch replay
                </button>
                <ShareReplay gameId={open.detail.id} />
              </>
            )}
            {open.detail.status === 'in_progress' && !playingHere && (
              <button class="primary" onClick={() => onContinue(open.detail)}>
                Continue this game
              </button>
            )}
          </div>
        </div>
      )}
      <ul class="game-list">
        {games?.map((g) => (
          <li key={g.id}>
            <button class="game-item" onClick={() => view(g.id)}>
              <span class="game-date">{new Date(g.createdAt).toLocaleDateString()}</span>
              <span class="game-players">
                {g.players.map((p) => (
                  <span key={p.slot} class={p.isMe ? 'me' : ''}>
                    {p.name} {p.score ?? '–'}
                  </span>
                ))}
              </span>
              <span class={`game-status ${g.status}`}>{STATUS[g.status]}</span>
            </button>
          </li>
        ))}
      </ul>
      <button class="primary" onClick={() => navigate('menu')}>
        Back
      </button>
    </div>
  );
}

/** Copies a link that opens this game's replay (for anyone on the player list). */
export function ShareReplay({ gameId }: { gameId: string }) {
  const [copied, setCopied] = useState(false);
  const link = `${location.origin}${location.pathname}#replay=${gameId}`;
  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(link);
          setCopied(true);
        } catch {
          window.prompt('Copy this link:', link);
        }
      }}
    >
      {copied ? 'Link copied' : 'Copy replay link'}
    </button>
  );
}
