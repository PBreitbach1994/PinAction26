import { useEffect } from 'preact/hooks';
import { BALLS, BOWLER_STYLES, COVERSTOCK_GRIP, OIL_PATTERNS, getOilPattern } from '@pinaction/core';
import { account } from '../net/account';
import { settings, updateSettings, type SetupPlayer } from '../settings';
import { navigate } from './nav';

const MAX_PLAYERS = 4;

export function Setup({ onStart }: { onStart: (players: SetupPlayer[], patternId: string) => void }) {
  const s = settings.value;
  const players = s.players;
  const pattern = getOilPattern(s.patternId);
  const a = account.value;
  const user = a.status === 'signed-in' ? a.user : null;

  // Signed in for the first time: fill in the first bowler from the profile.
  useEffect(() => {
    if (!user || players.some((p) => p.isMe && p.name !== 'Player 1')) return;
    const me = players.findIndex((p) => p.isMe);
    const i = me < 0 ? 0 : me;
    const prefs = user.preferences;
    setPlayer(i, {
      isMe: true,
      name: user.displayName.slice(0, 16),
      ...(prefs.styleId && { styleId: prefs.styleId }),
      ...(prefs.hand && { hand: prefs.hand }),
      ...(prefs.ballId && { ballId: prefs.ballId }),
    });
  }, [user?.id]);

  const setPlayer = (i: number, patch: Partial<SetupPlayer>) =>
    updateSettings({ players: players.map((p, k) => (k === i ? { ...p, ...patch } : p)) });
  const addPlayer = () =>
    updateSettings({
      players: [...players, { ...players[players.length - 1], name: `Player ${players.length + 1}`, isMe: false }],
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
            {user && (
              <label class="check">
                <input
                  type="checkbox"
                  checked={!!p.isMe}
                  onChange={(e) =>
                    updateSettings({ players: players.map((q, k) => ({ ...q, isMe: k === i ? e.currentTarget.checked : false })) })
                  }
                />
                This is me (counts towards my stats)
              </label>
            )}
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
