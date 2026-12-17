import { gameStats, type Match } from '@pinaction/core';
import { account } from '../net/account';

export function Results({
  match,
  onAgain,
  onMenu,
  againLabel = 'Bowl again',
}: {
  match: Match;
  onAgain: () => void;
  onMenu: () => void;
  againLabel?: string;
}) {
  const rows = match.players.map((p) => ({ name: p.setup.name, ...gameStats(p.game) })).sort((a, b) => b.score - a.score);
  const multi = rows.length > 1;
  return (
    <div class="results-overlay">
      <div class="results">
        <h2>{multi ? `${rows[0].name} wins!` : 'Game over'}</h2>
        <table>
          <thead>
            <tr>
              <th>Bowler</th>
              <th>Score</th>
              <th>Strikes</th>
              <th>Spares</th>
              <th>Opens</th>
              <th>Splits made</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                <td>{r.name}</td>
                <td class="big-num">{r.score}</td>
                <td>{r.strikes}</td>
                <td>{r.spares}</td>
                <td>{r.opens}</td>
                <td>
                  {r.splitsConverted}/{r.splits}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p class="muted small">
          {account.value.status === 'signed-in' ? 'Saved to your history.' : 'Sign in to keep your games and build your average.'}
        </p>
        <div class="setup-actions">
          <button onClick={onMenu}>Menu</button>
          <button class="primary big" onClick={onAgain}>
            {againLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
