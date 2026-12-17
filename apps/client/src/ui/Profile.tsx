import { useEffect, useState } from 'preact/hooks';
import { BALLS, BOWLER_STYLES } from '@pinaction/core';
import { account } from '../net/account';
import { api, type Stats } from '../net/api';
import { navigate } from './nav';

export function Profile() {
  const a = account.value;
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(a.status === 'signed-in' ? a.user.displayName : '');
  const [status, setStatus] = useState('');

  useEffect(() => {
    api.stats().then(setStats, (e: Error) => setError(e.message));
  }, []);

  if (a.status !== 'signed-in') {
    return (
      <div class="screen profile">
        <h2>My stats</h2>
        <p class="muted">Sign in to see your stats.</p>
        <button class="primary" onClick={() => navigate('menu')}>
          Back
        </button>
      </div>
    );
  }
  const prefs = a.user.preferences;

  const save = async (patch: Parameters<typeof api.updateMe>[0]) => {
    setStatus('Saving…');
    try {
      const user = await api.updateMe(patch);
      account.value = { status: 'signed-in', user };
      setStatus('Saved');
    } catch (e) {
      setStatus((e as Error).message);
    }
  };

  return (
    <div class="screen profile">
      <h2>{a.user.displayName}</h2>
      <p class="muted">{a.user.email}</p>
      <section>
        <h3>Career numbers</h3>
        {error && <p class="error">{error}</p>}
        {!stats && !error && <p class="muted">Loading…</p>}
        {stats && stats.games === 0 && <p class="muted">Finish a game while signed in and your numbers show up here.</p>}
        {stats && stats.games > 0 && (
          <>
            <div class="stat-grid">
              <Stat label="Average" value={stats.average} />
              <Stat label="High game" value={stats.highGame} />
              <Stat label="Games" value={stats.games} />
              <Stat label="Strike %" value={stats.strikePct === null ? '—' : `${stats.strikePct}%`} />
              <Stat label="Strikes" value={stats.strikes} />
              <Stat label="Spares" value={stats.spares} />
              <Stat label="Open frames" value={stats.opens} />
              <Stat label="Splits made" value={`${stats.splitsConverted}/${stats.splits}`} />
            </div>
            <h3>Last {stats.recent.length} games</h3>
            <div class="recent-bars" aria-label="Recent scores">
              {[...stats.recent].reverse().map((g) => (
                <div class="recent-bar" key={g.completedAt} title={`${g.score} on ${new Date(g.completedAt).toLocaleDateString()}`}>
                  <div class="bar" style={{ height: `${Math.max(4, (g.score / 300) * 100)}%` }} />
                  <span>{g.score}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
      <section>
        <h3>Profile</h3>
        <label>
          Display name
          <input value={name} maxLength={24} onInput={(e) => setName(e.currentTarget.value)} />
        </label>
        <button disabled={!name.trim() || name.trim() === a.user.displayName} onClick={() => save({ displayName: name.trim() })}>
          Save name
        </button>
        <h3>Your defaults for new games</h3>
        <label>
          Style
          <select value={prefs.styleId ?? ''} onChange={(e) => save({ preferences: { ...prefs, styleId: e.currentTarget.value } })}>
            <option value="">—</option>
            {BOWLER_STYLES.map((s) => (
              <option value={s.id} key={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Hand
          <select
            value={prefs.hand ?? ''}
            onChange={(e) => save({ preferences: { ...prefs, hand: e.currentTarget.value as 'right' | 'left' } })}
          >
            <option value="">—</option>
            <option value="right">Right</option>
            <option value="left">Left</option>
          </select>
        </label>
        <label>
          Ball
          <select value={prefs.ballId ?? ''} onChange={(e) => save({ preferences: { ...prefs, ballId: e.currentTarget.value } })}>
            <option value="">—</option>
            {BALLS.map((b) => (
              <option value={b.id} key={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <p class="muted small">{status}</p>
      </section>
      <button class="primary" onClick={() => navigate('menu')}>
        Back
      </button>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number | null }) {
  return (
    <div class="stat">
      <div class="stat-value">{value ?? '—'}</div>
      <div class="stat-label">{label}</div>
    </div>
  );
}
