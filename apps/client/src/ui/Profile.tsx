import { useEffect, useState } from 'preact/hooks';
import { BALLS, BOWLER_STYLES, getOilPattern, HONORS } from '@pinaction/core';
import { ScoreCardDialog, sheetFromReplay, type ScoreCard } from './scoreCard';
import { account } from '../net/account';
import { api, type Honors, type Stats } from '../net/api';
import { navigate } from './nav';

export function Profile({ onWatch }: { onWatch?: (gameId: string) => void } = {}) {
  const a = account.value;
  const [stats, setStats] = useState<Stats | null>(null);
  const [honors, setHonors] = useState<Honors | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(a.status === 'signed-in' ? a.user.displayName : '');
  const [status, setStatus] = useState('');

  useEffect(() => {
    api.stats().then(setStats, (e: Error) => setError(e.message));
    api.honors().then(setHonors, () => {});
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
              {honors && (
                <>
                  <Stat label="Spare %" value={pct(honors.stats.sparePct)} />
                  <Stat label="Single-pin %" value={pct(honors.stats.singlePinPct)} />
                  <Stat label="Split conversion" value={pct(honors.stats.splitPct)} />
                  <Stat label="Clean games" value={honors.stats.cleanGames} />
                  <Stat label="200+ games" value={honors.stats.games200} />
                  <Stat label="250+ games" value={honors.stats.games250} />
                  <Stat label="Most strikes in a row" value={honors.stats.longestStreak} />
                  <Stat label="7-10s made" value={`${honors.stats.sevenTen.made}/${honors.stats.sevenTen.left}`} />
                </>
              )}
            </div>
            {honors && honors.stats.toughestSpares.length > 0 && (
              <>
                <h3>Your toughest spares</h3>
                <ul class="tough-spares">
                  {honors.stats.toughestSpares.map((t) => (
                    <li key={t.leave}>
                      <b>{t.leave.includes('-') ? t.leave : `${t.leave} pin`}</b>
                      <span class="muted small">
                        {' '}
                        made {t.made} of {t.left} ({Math.round((100 * t.made) / t.left)}%)
                      </span>
                    </li>
                  ))}
                </ul>
                <p class="muted small">In a game, press 🎯 Spare line at a leave for where to stand and aim.</p>
              </>
            )}
            {honors && <HonorRoll honors={honors.honors} onWatch={onWatch} />}
            <h3>{stats.recent.length === 1 ? 'Last game' : `Last ${stats.recent.length} games`}</h3>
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

const pct = (v: number | null) => (v === null ? '—' : `${v}%`);

/** Honor scores first, then milestones, newest first within each. */
function HonorRoll({ honors, onWatch }: { honors: Honors['honors']; onWatch?: (gameId: string) => void }) {
  const [card, setCard] = useState<ScoreCard | null>(null);
  const share = async (h: Honors['honors'][number]) => {
    try {
      const games = await Promise.all(h.gameIds.map((id) => api.replay(id)));
      const sheets = games.map((g) => sheetFromReplay(g));
      const series = h.gameIds.length > 1;
      setCard({
        headline: series ? `${h.score} SERIES` : HONORS[h.id].kind === 'honor' ? HONORS[h.id].name.toUpperCase() : `${h.score} GAME`,
        name: sheets[0].name,
        details: [new Date(h.date).toLocaleDateString(), getOilPattern(games[0].patternId).name].join(' · '),
        sheets: sheets.map((s) => s.sheet),
      });
    } catch (e) {
      window.alert((e as Error).message);
    }
  };
  const of = (kind: 'honor' | 'milestone') => honors.filter((h) => HONORS[h.id].kind === kind);
  const list = (items: Honors['honors']) => (
    <ul class="honor-list">
      {items.map((h) => (
        <li class={`honor ${h.id}`} key={`${h.id}-${h.gameIds.join()}`}>
          <span class="honor-score">{h.score}</span>
          <span>
            <b>{HONORS[h.id].name}</b>
            <span class="muted small"> · {new Date(h.date).toLocaleDateString()}</span>
            <div class="muted small">{HONORS[h.id].description}</div>
          </span>
          <button
            class="honor-watch"
            onClick={() => void share(h)}
            aria-label={`Share a score card of the ${HONORS[h.id].name}`}
            title="Score card"
          >
            📷
          </button>
          {onWatch && (
            <button class="honor-watch" onClick={() => onWatch(h.gameIds[0])} aria-label={`Watch the ${HONORS[h.id].name}`}>
              ▶
            </button>
          )}
        </li>
      ))}
    </ul>
  );
  const top = of('honor');
  const milestones = of('milestone');
  return (
    <>
      {card && <ScoreCardDialog card={card} onClose={() => setCard(null)} />}
      <h3>Honor scores</h3>
      {top.length ? list(top) : <p class="muted">None yet: 300 games, 299s, 11 in a row, 700 and 800 series and the 7-10 show up here.</p>}
      {milestones.length > 0 && (
        <>
          <h3>Milestones</h3>
          {list(milestones)}
        </>
      )}
    </>
  );
}
