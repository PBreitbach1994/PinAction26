import { useEffect, useState } from 'preact/hooks';
import { getOilPattern, OIL_PATTERNS } from '@pinaction/core';
import { account } from '../net/account';
import { api, type Duel, type WatchableRoom } from '../net/api';
import { WatchButton } from './watch';
import { live, liveError, liveRoom, liveStatus } from '../net/live';
import { settings } from '../settings';
import { navigate } from './nav';
import { pairOf } from './Setup';
import { careerForOnline, loadCareerForOnline, onlineBowler } from '../net/onlineBowler';
import { getBall, getStyle } from '@pinaction/core';
import { updateSettings } from '../settings';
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

/** What the server needs about you for an online game (see onlineBowler). */
export function mySetup() {
  const b = onlineBowler();
  return { styleId: b.styleId, hand: b.hand, ballId: b.ballId, release: b.release };
}

export function Online({ onBowlDuel, onBowl }: { onBowlDuel: (duel: Duel) => void; onBowl: (r: BowlRequest) => void }) {
  const [tab, setTab] = useState<Tab>(onlineTab);
  useEffect(() => void loadCareerForOnline(), []);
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
      <BowlerChoice />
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
  const [pair, setPair] = useState(true);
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
        <label class="check">
          <input type="checkbox" checked={pair} onChange={(e) => setPair(e.currentTarget.checked)} />
          Lane pair ({pairOf(lane)}-{pairOf(lane) + 1}): left lane, then right, changing each frame
        </label>
        <button
          class="primary"
          onClick={() => live.create(patternId, pair ? pairOf(lane) : lane, { ...mySetup(), look: settings.value.look }, pair)}
        >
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
          <button
            class="primary"
            disabled={code.trim().length !== 5}
            onClick={() => live.join(code, { ...mySetup(), look: settings.value.look })}
          >
            Join
          </button>
        </div>
        {liveStatus.value === 'connecting' && <p class="muted">Connecting…</p>}
        {error && <p class="error">{error}</p>}
        <WatchList />
      </section>
    );

  const me = room.seats.find((s) => s.isYou);
  return (
    <section class="live lobby">
      <div class="room-code" aria-label="Room code">
        {room.code}
      </div>
      <p class="muted">
        {room.watching ? "You're watching this game." : 'Share this code.'} {getOilPattern(room.patternId).name} on lane {room.lane}.
        {!!room.watchers && ` ${room.watchers} watching.`}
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
          {room.watching ? 'Stop watching' : 'Leave room'}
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
              {d.them.score != null ? (
                <>
                  {d.them.score} <WatchButton gameId={d.them.gameId} label={`Watch ${d.opponent}'s game`} />
                </>
              ) : d.them.finished ? (
                'bowled (bowl yours to see)'
              ) : d.them.started ? (
                'in progress'
              ) : (
                'not bowled'
              )}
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

/** Bowl online as your career bowler (arsenal and numbers) or your Play bowler. */
function BowlerChoice() {
  const c = careerForOnline.value;
  const hasCareer = !!c && c.arsenal.length > 0;
  const choice = hasCareer ? settings.value.onlineBowler : 'play';
  const b = onlineBowler();
  return (
    <section class="online-bowler">
      <div class="toggle-group" role="group" aria-label="Bowl online as">
        <button class={choice === 'career' ? 'on' : ''} disabled={!hasCareer} onClick={() => updateSettings({ onlineBowler: 'career' })}>
          My career bowler
        </button>
        <button class={choice === 'play' ? 'on' : ''} onClick={() => updateSettings({ onlineBowler: 'play' })}>
          My Play bowler
        </button>
      </div>
      <p class="muted small">
        {getStyle(b.styleId).name}, {b.hand}-handed
        {b.release
          ? ` · your numbers: ${b.release.revRpm} rpm, tilt ${b.release.axisTiltDeg}°, rotation ${b.release.axisRotationDeg}°`
          : ''}{' '}
        · bag: {b.bag.map((x) => getBall(x.ballId).name).join(', ')}
        {!hasCareer && c !== undefined && ' (start a career to bowl online with your arsenal)'}
      </p>
    </section>
  );
}

/** Live games in progress that anyone can watch. */
function WatchList() {
  const [rooms, setRooms] = useState<WatchableRoom[] | null>(null);
  useEffect(() => {
    let stopped = false;
    const load = () =>
      api.liveRooms().then(
        (r) => !stopped && setRooms(r),
        () => !stopped && setRooms([]),
      );
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);
  return (
    <>
      <h3>Watch a game</h3>
      {rooms === null ? (
        <p class="muted">Loading…</p>
      ) : rooms.length === 0 ? (
        <p class="muted">Nobody is bowling a live game right now.</p>
      ) : (
        <ul class="game-list watch-list">
          {rooms.map((r) => (
            <li class="member" key={r.code}>
              <span>
                {r.bowlers.map((b) => `${b.name} ${b.score}`).join(' · ')}
                <br />
                <span class="muted small">
                  Room {r.code} · frame {r.frame} · {getOilPattern(r.patternId).name}
                  {r.lane ? ` · lane ${r.lane}` : ''}
                  {r.watchers ? ` · ${r.watchers} watching` : ''}
                </span>
              </span>
              <button class="primary" onClick={() => live.watch(r.code)}>
                Watch
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
