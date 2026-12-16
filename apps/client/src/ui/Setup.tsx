import { BALLS, BOWLER_STYLES, COVERSTOCK_GRIP, OIL_PATTERNS, getOilPattern, type PlayerSetup } from '@pinaction/core';
import { settings, updateSettings } from '../settings';
import { navigate } from './nav';

const MAX_PLAYERS = 4;

export function Setup({ onStart }: { onStart: (players: PlayerSetup[], patternId: string) => void }) {
  const s = settings.value;
  const players = s.players;
  const pattern = getOilPattern(s.patternId);

  const setPlayer = (i: number, patch: Partial<PlayerSetup>) =>
    updateSettings({ players: players.map((p, k) => (k === i ? { ...p, ...patch } : p)) });
  const addPlayer = () =>
    updateSettings({
      players: [...players, { ...players[players.length - 1], name: `Player ${players.length + 1}` }],
    });
  const removePlayer = (i: number) => updateSettings({ players: players.filter((_, k) => k !== i) });

  return (
    <div class="screen setup">
      <h2>New game</h2>
      <section>
        <h3>Lane conditions</h3>
        <select value={s.patternId} onChange={(e) => updateSettings({ patternId: e.currentTarget.value })} aria-label="Oil pattern">
          {OIL_PATTERNS.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <p class="muted">{pattern.description}</p>
      </section>
      <section>
        <h3>Bowlers</h3>
        <p class="muted">Take turns on this device. Up to {MAX_PLAYERS} players.</p>
        {players.map((p, i) => (
          <div class="player-card" key={i}>
            <input
              value={p.name}
              maxLength={16}
              aria-label={`Player ${i + 1} name`}
              onInput={(e) => setPlayer(i, { name: e.currentTarget.value || `Player ${i + 1}` })}
            />
            <label>
              Style
              <select value={p.styleId} onChange={(e) => setPlayer(i, { styleId: e.currentTarget.value })}>
                {BOWLER_STYLES.map((st) => (
                  <option value={st.id} key={st.id}>
                    {st.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Ball
              <select value={p.ballId} onChange={(e) => setPlayer(i, { ballId: e.currentTarget.value })}>
                {BALLS.map((b) => (
                  <option value={b.id} key={b.id}>
                    {b.name} ({COVERSTOCK_GRIP[b.coverstock].label})
                  </option>
                ))}
              </select>
            </label>
            <div class="toggle-group" role="group" aria-label="Hand">
              {(['right', 'left'] as const).map((h) => (
                <button class={p.hand === h ? 'on' : ''} onClick={() => setPlayer(i, { hand: h })} key={h}>
                  {h === 'right' ? 'Right-handed' : 'Left-handed'}
                </button>
              ))}
            </div>
            <label class="check">
              <input type="checkbox" checked={p.bumpers} onChange={(e) => setPlayer(i, { bumpers: e.currentTarget.checked })} />
              Bumpers
            </label>
            <p class="muted small">{BOWLER_STYLES.find((st) => st.id === p.styleId)?.description}</p>
            {players.length > 1 && (
              <button class="link" onClick={() => removePlayer(i)}>
                Remove
              </button>
            )}
          </div>
        ))}
        {players.length < MAX_PLAYERS && (
          <button class="secondary" onClick={addPlayer}>
            + Add bowler
          </button>
        )}
      </section>
      <div class="setup-actions">
        <button onClick={() => navigate('menu')}>Back</button>
        <button class="primary big" onClick={() => onStart(players, s.patternId)}>
          Start game
        </button>
      </div>
    </div>
  );
}
