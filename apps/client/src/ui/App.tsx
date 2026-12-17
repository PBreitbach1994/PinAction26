import { GameController } from '../game/controller';
import { signedInUser } from '../net/account';
import type { GameDetail } from '../net/api';
import { loadLocalGame } from '../net/localGame';
import { settings, type SetupPlayer } from '../settings';
import { Admin } from './Admin';
import { History } from './History';
import { Profile } from './Profile';
import { Help } from './Help';
import { Hud } from './Hud';
import { Menu } from './Menu';
import { navigate, screen } from './nav';
import { SettingsScreen } from './SettingsScreen';
import { Setup } from './Setup';

export function App({ ctl, error }: { ctl: GameController | null; error: string | null }) {
  const s = screen.value;
  if (s === 'error' || error)
    return (
      <div class="screen">
        <h2>Something went wrong</h2>
        <p>{error ?? 'Unknown error'}</p>
        <p class="muted">PinAction26 needs a browser with WebGL and WebAssembly (any recent Chrome, Edge, Firefox or Safari).</p>
      </div>
    );
  if (s === 'loading' || !ctl)
    return (
      <div class="screen loading">
        <div class="logo">
          PIN<span>ACTION</span>26
        </div>
        <p>Racking the pins…</p>
      </div>
    );

  /** A new game replaces any unfinished one (after asking). */
  const start = (players: SetupPlayer[], patternId: string) => {
    const saved = loadLocalGame();
    if (saved) {
      if (!window.confirm('Start a new game? Your unfinished game will be marked as abandoned.')) return;
      GameController.abandonSaved(saved);
    }
    const user = signedInUser();
    ctl.start(
      players.map((p) => ({ ...p, isMe: !!user && !!p.isMe })),
      patternId,
      { save: true, upload: !!user },
    );
    navigate('game');
  };
  const resume = () => {
    const saved = loadLocalGame();
    if (!saved) return;
    ctl.resume(saved);
    navigate('game');
  };
  const continueFromServer = (g: GameDetail) => {
    ctl.resumeFromServer(g);
    navigate('game');
  };
  const again = () => start(settings.value.players, settings.value.patternId);

  return (
    <>
      {s === 'menu' && <Menu onResume={resume} />}
      {s === 'setup' && <Setup onStart={start} />}
      {s === 'settings' && <SettingsScreen />}
      {s === 'help' && <Help />}
      {s === 'profile' && <Profile />}
      {s === 'admin' && <Admin />}
      {s === 'history' && <History onContinue={continueFromServer} />}
      {s === 'game' && <Hud ctl={ctl} onAgain={again} />}
    </>
  );
}
