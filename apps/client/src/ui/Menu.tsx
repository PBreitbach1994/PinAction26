import { account } from '../net/account';
import { loadLocalGame } from '../net/localGame';
import { AccountBar } from './AccountBar';
import { navigate } from './nav';

const COMING = [{ icon: '📅', title: 'Leagues & tournaments', text: 'Weekly league nights with handicaps, plus bracket tournaments.' }];

export function Menu({ onResume, onRejoin }: { onResume: () => void; onRejoin?: () => void }) {
  const saved = loadLocalGame();
  const a = account.value;
  const signedIn = a.status === 'signed-in';
  const isAdmin = a.status === 'signed-in' && a.user.admin;
  // Signed in, but not on the player list: nothing to play until an admin adds them.
  const locked = a.status === 'not-invited';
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
            Rejoin live game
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
        {signedIn && <button onClick={() => navigate('online')}>🌐 Online: live & duels</button>}
        <button onClick={() => navigate('balls')}>🎳 Ball wall</button>
        {signedIn && (
          <div class="menu-row">
            <button onClick={() => navigate('profile')}>My stats</button>
            <button onClick={() => navigate('history')}>History</button>
          </div>
        )}
        {isAdmin && <button onClick={() => navigate('admin')}>Admin: player list</button>}
        <div class="menu-row">
          <button onClick={() => navigate('settings')}>Settings</button>
          <button onClick={() => navigate('help')}>How to play</button>
        </div>
      </div>
      <div class="coming">
        <h2>Coming soon</h2>
        <div class="coming-grid">
          {COMING.map((c) => (
            <div class="coming-card" key={c.title}>
              <div class="coming-icon">{c.icon}</div>
              <div>
                <div class="coming-title">{c.title}</div>
                <div class="coming-text">{c.text}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
