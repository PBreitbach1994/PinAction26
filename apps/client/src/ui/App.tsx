import type { PlayerSetup } from '@pinaction/core';
import type { GameController } from '../game/controller';
import { settings } from '../settings';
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

  const start = (players: PlayerSetup[], patternId: string) => {
    ctl.start(players, patternId);
    navigate('game');
  };
  const again = () => start(settings.value.players, settings.value.patternId);

  return (
    <>
      {s === 'menu' && <Menu />}
      {s === 'setup' && <Setup onStart={start} />}
      {s === 'settings' && <SettingsScreen />}
      {s === 'help' && <Help />}
      {s === 'game' && <Hud ctl={ctl} onAgain={again} />}
    </>
  );
}
