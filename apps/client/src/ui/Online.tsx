import { useEffect, useState } from 'preact/hooks';
import { getOilPattern, OIL_PATTERNS } from '@pinaction/core';
import { account } from '../net/account';
import { api, type Duel } from '../net/api';
import { live, liveError, liveRoom, liveStatus } from '../net/live';
import { settings } from '../settings';
import { navigate } from './nav';
import { Leagues, Tournaments, type BowlRequest } from './Leagues';

type Tab = 'live' | 'duels' | 'leagues' | 'tournaments';
const TABS: [Tab, string][] = [
  ['live', 'Live'],
  ['duels', 'Duels'],
  ['leagues', 'Leagues'],
  ['tournaments', 'Tournaments'],
];

/** Remembered so "Back to league" returns to the same tab. */
let onlineTab: Tab = 'live';

/** The bowler's own setup, from the first "me" player in settings. */
export function mySetup() {
  const me = settings.value.players.find((p) => p.isMe) ?? settings.value.players[0];
  return { styleId: me.styleId, hand: me.hand, ballId: me.ballId, release: me.release ?? null };
}

export function Online({ onBowlDuel, onBowl }: { onBowlDuel: (duel: Duel) => void; onBowl: (r: BowlRequest) => void }) {
  const [tab, setTab] = useState<Tab>(onlineTab);
  const choose = (t: Tab) => {
    onlineTab = t;
    setTab(t);
  };
  if (account.value.status !== 'signed-in')
    return (
      <div class="screen online">
        <h2>Online</h2>
        <p class="muted">Sign in to bowl against other people.</p>
        <button onClick={() => navigate('menu')}>Back</button>
      </div>
    );
  return (
    <div class="screen online">
      <h2>Online</h2>
      <div class="tabs" role="tablist">
        {TABS.map(([t, label]) => (
          <button role="tab" key={t} aria-selected={tab === t} class={tab === t ? 'on' : ''} onClick={() => choose(t)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'live' && <Live />}
      {tab === 'duels' && <Duels onBowl={onBowlDuel} />}
      {tab === 'leagues' && <Leagues onBowl={onBowl} setup={mySetup} />}
      {tab === 'tournaments' && <Tournaments onBowl={onBowl} setup={mySetup} />}
      <button onClick={() => navigate('menu')}>Back</button>
    </div>
  );
}

function Live() {
  const room = liveRoom.value;
  const [code, setCode] = useState('');
  const [patternId, setPatternId] = useState(settings.value.patternId);
  const [lane, setLane] = useState(settings.value.lane || 7);
  const error = liveError.value;

  if (!room)
    return (
      <section class="live">
        <p class="muted">Bowl together in real time: each of you on your own phone or computer. Up to four bowlers.</p>
        <h3>Start a room</h3>
        <label>
          Oil
          <select value={patternId} onChange={(e) => setPatternId(e.currentTarget.value)} aria-label="Room oil pattern">
            {OIL_PATTERNS.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Lane
          <select value={String(lane)} onChange={(e) => setLane(Number(e.currentTarget.value))} aria-label="Room lane">
            {Array.from({ length: 24 }, (_, i) => (
              <option value={String(i + 1)} key={i}>
                Lane {i + 1}
              </option>
            ))}
          </select>
        </label>
        <button class="primary" onClick={() => live.create(patternId, lane, mySetup())}>
          Create room
        </button>
        <h3>Join a room</h3>
        <div class="join-row">
          <input
            value={code}
            maxLength={5}
            placeholder="CODE"
            aria-label="Room code"
            onInput={(e) => setCode(e.currentTarget.value.toUpperCase())}
            class="code-input"
          />
          <button class="primary" disabled={code.trim().length !== 5} onClick={() => live.join(code, mySetup())}>
            Join
          </button>
        </div>
        {liveStatus.value === 'connecting' && <p class="muted">Connecting…</p>}
        {error && <p class="error">{error}</p>}
      </section>
    );

  const me = room.seats.find((s) => s.isYou);
  return (
    <section class="live lobby">
      <div class="room-code" aria-label="Room code">
        {room.code}
      </div>
      <p class="muted">
        Share this code. {getOilPattern(room.patternId).name} on lane {room.lane}.
      </p>
      <ul class="game-list">
        {room.seats.map((s, i) => (
          <li class="member" key={i}>
            <span>
              <span class={`dot ${s.connected ? 'on' : ''}`} /> {s.name} {s.isYou && <span class="muted">(you)</span>}
            </span>
            {s.isHost && <span class="badge">host</span>}
          </li>
        ))}
      </ul>
      {liveStatus.value === 'reconnecting' && <p class="muted">Reconnecting…</p>}
      {error && <p class="error">{error}</p>}
      <div class="challenge-actions">
        {me?.isHost && room.status === 'lobby' && (
          <button class="primary big" disabled={room.seats.length < 2} onClick={() => live.start()}>
            {room.seats.length < 2 ? 'Waiting for bowlers…' : 'Start game'}
          </button>
        )}
        {!me?.isHost && room.status === 'lobby' && <p class="muted">Waiting for the host to start…</p>}
        <button class="danger" onClick={() => live.leave()}>
          Leave room
        </button>
      </div>
    </section>
  );
}

function Duels({ onBowl }: { onBowl: (d: Duel) => void }) {
  const [duels, setDuels] = useState<Duel[] | null>(null);
  const [players, setPlayers] = useState<{ id: string; name: string }[]>([]);
  const [opponent, setOpponent] = useState('');
  const [patternId, setPatternId] = useState(settings.value.patternId);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);

  const load = () => api.duels().then(setDuels, (e: Error) => setMessage({ text: e.message, bad: true }));
  useEffect(() => {
    void load();
    api.players().then(setPlayers, () => {});
  }, []);

  const challenge = async () => {
    try {
      await api.createDuel(opponent, patternId);
      setMessage({ text: 'Challenge sent. Bowl your game whenever you like.' });
      await load();
    } catch (e) {
      setMessage({ text: (e as Error).message, bad: true });
    }
  };

  return (
    <section class="duels">
      <p class="muted">
        Bowl now, compare later: you each bowl one game on the same oil, whenever suits you. Scores show once you have bowled.
      </p>
      <h3>New challenge</h3>
      <label>
        Opponent
        <select value={opponent} onChange={(e) => setOpponent(e.currentTarget.value)} aria-label="Opponent">
          <option value="">Choose…</option>
          {players.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Oil
        <select value={patternId} onChange={(e) => setPatternId(e.currentTarget.value)} aria-label="Duel oil pattern">
          {OIL_PATTERNS.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <button class="primary" disabled={!opponent} onClick={challenge}>
        Send challenge
      </button>
      {message && <p class={message.bad ? 'error' : 'ok'}>{message.text}</p>}
      <h3>Your duels</h3>
      {duels?.length === 0 && <p class="muted">No duels yet.</p>}
      <ul class="challenge-list">
        {duels?.map((d) => (
          <li class="challenge-card duel" key={d.id}>
            <div class="challenge-head">
              <div>
                <div class="ball-name">
                  {d.iChallenged ? 'You' : d.opponent} vs {d.iChallenged ? d.opponent : 'you'}
                </div>
                <div class="muted small">
                  {getOilPattern(d.patternId).name} · {new Date(d.createdAt).toLocaleDateString()}
                </div>
              </div>
              <div class="challenge-best">
                {d.result ? (
                  <div class={`duel-result ${d.result}`}>{{ won: 'Won', lost: 'Lost', tied: 'Tied' }[d.result]}</div>
                ) : (
                  <div class="muted small">{d.status === 'declined' ? 'Declined' : 'Open'}</div>
                )}
              </div>
            </div>
            <p class="small">
              You: {d.me.finished ? d.me.score : d.me.gameId ? 'in progress' : 'not bowled'} · {d.opponent}:{' '}
              {d.them.score != null
                ? d.them.score
                : d.them.finished
                  ? 'bowled (bowl yours to see)'
                  : d.them.started
                    ? 'in progress'
                    : 'not bowled'}
            </p>
            {d.status === 'open' && !d.me.finished && (
              <div class="challenge-actions">
                <button class="primary" onClick={() => onBowl(d)}>
                  {d.me.gameId ? 'Continue your game' : 'Bowl your game'}
                </button>
                {!d.iChallenged && !d.me.gameId && (
                  <button
                    class="danger"
                    onClick={async () => {
                      await api.declineDuel(d.id);
                      await load();
                    }}
                  >
                    Decline
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
