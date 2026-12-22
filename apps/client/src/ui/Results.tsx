import { useState } from 'preact/hooks';
import { gameHonors, gameReport, gameStats, getCenter, getOilPattern, HONORS, type Match } from '@pinaction/core';
import { settings } from '../settings';
import { ScoreCardDialog, sheetOf, type ScoreCard } from './scoreCard';
import { FieldResult } from './LiveField';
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
  const rows = match.players.map((p, i) => ({ name: p.setup.name, index: i, ...gameStats(p.game) })).sort((a, b) => b.score - a.score);
  const [card, setCard] = useState<ScoreCard | null>(null);
  const shareCard = (i: number) => {
    const p = match.players[i];
    const honor = gameHonors(gameReport(p.game)).find((h) => h === 'perfect' || h === 'near-perfect' || h === 'eleven-in-a-row');
    const sheet = sheetOf(p.game);
    setCard({
      headline: honor === 'perfect' ? '300 GAME' : honor ? `${sheet.score} · ${HONORS[honor].name.toUpperCase()}` : `${sheet.score} GAME`,
      name: p.setup.name,
      details: [new Date().toLocaleDateString(), getCenter(settings.value.centerId).name, getOilPattern(match.patternId).name].join(' · '),
      sheets: [sheet],
    });
  };
  const multi = rows.length > 1;
  return (
    <div class="results-overlay">
      {card && <ScoreCardDialog card={card} onClose={() => setCard(null)} />}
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
              <th />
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
                <td>
                  <button
                    class="small"
                    onClick={() => shareCard(r.index)}
                    aria-label={`Score card for ${r.name}`}
                    title="Share a score card"
                  >
                    📷
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <FieldResult match={match} />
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
