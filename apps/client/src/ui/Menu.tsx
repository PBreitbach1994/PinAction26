import { useEffect, useState } from 'preact/hooks';
import { account } from '../net/account';
import { api } from '../net/api';
import { install, installPrompt } from '../net/install';
import { liveRoom } from '../net/live';
import { loadLocalGame } from '../net/localGame';
import { AccountBar } from './AccountBar';
import { navigate } from './nav';

export function Menu({ onResume, onRejoin }: { onResume: () => void; onRejoin?: () => void }) {
  const saved = loadLocalGame();
  const a = account.value;
  const signedIn = a.status === 'signed-in';
  const isAdmin = a.status === 'signed-in' && a.user.admin;
  // Signed in, but not on the player list: nothing to play until an admin adds them.
  const locked = a.status === 'not-invited';
  // Games waiting online (duels, league nights, tournament matches).
  const [todo, setTodo] = useState(0);
  useEffect(() => {
    if (signedIn)
      api.onlineTodo().then(
        (t) => setTodo(t.total),
        () => {},
      );
  }, [signedIn]);
  return (
    <div class="screen menu">
      <h1 class="logo">
        PIN<span>ACTION</span>26
      </h1>
      <p class="tagline">3D bowling with real lane physics</p>
      <AccountBar />
      <div class="menu-buttons">
        {onRejoin && (
          <button class="primary big" onClick={onRejoin}>
            {liveRoom.value?.watching ? 'Back to watching' : 'Rejoin live game'}
          </button>
        )}
        {!locked && saved && (
          <button class="primary big" onClick={onResume}>
            Resume game <span class="small">({saved.players.map((p) => p.name).join(', ')})</span>
          </button>
        )}
        {!locked && (
          <button class={`${saved ? '' : 'primary '}big`} onClick={() => navigate('setup')}>
            {saved ? 'New game' : 'Play'}
          </button>
        )}
        {!locked && (
          <div class="menu-row">
            <button onClick={() => navigate('career')}>🏆 Career</button>
            <button onClick={() => navigate('challenges')}>🎯 Challenges</button>
          </div>
        )}
        {signedIn && (
          <button onClick={() => navigate('online')}>
            🌐 Online: live, duels, leagues & tournaments
            {todo > 0 && (
              <span class="badge todo" title="Games waiting for you">
                {todo} to bowl
              </span>
            )}
          </button>
        )}
        <div class="menu-row">
          <button onClick={() => navigate('balls')}>🎳 Ball wall</button>
          <button onClick={() => navigate('look')}>👕 My bowler</button>
        </div>
        {signedIn && (
          <div class="menu-row">
            <button onClick={() => navigate('profile')}>My stats</button>
            <button onClick={() => navigate('history')}>History</button>
          </div>
        )}
        {signedIn && <button onClick={() => navigate('records')}>🏅 Honor board</button>}
        {isAdmin && <button onClick={() => navigate('admin')}>Admin: updates & player list</button>}
        {installPrompt.value && <button onClick={() => void install()}>📲 Install the app</button>}
        <div class="menu-row">
          <button onClick={() => navigate('settings')}>Settings</button>
          <button onClick={() => navigate('help')}>How to play</button>
        </div>
      </div>
    </div>
  );
}
