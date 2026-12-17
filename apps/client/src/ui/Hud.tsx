import { game, type GameController } from '../game/controller';
import { settings, updateSettings } from '../settings';
import { AimPanel } from './AimPanel';
import { SaveChip } from './AccountBar';
import { Celebration } from './Celebration';
import { Meter } from './Meter';
import { navigate } from './nav';
import { Results } from './Results';
import { Scoreboard } from './Scoreboard';
import { ShotInfo } from './ShotInfo';

const PROMPTS: Record<string, string> = {
  aiming: 'Line up, then press Bowl',
  swinging: 'Press to set power… then again on the release line',
  rolling: 'Press to fast-forward',
  result: '',
  over: '',
};

export function Hud({ ctl, onAgain }: { ctl: GameController; onAgain: () => void }) {
  // Reading the version subscribes this component to match changes.
  const version = game.version.value;
  const match = ctl.match;
  if (!match) return null;
  const phase = game.phase.value;
  const s = settings.value;
  return (
    <div class="hud" data-version={version}>
      <div class="hud-top">
        <Scoreboard match={match} />
        <div class="hud-buttons">
          <SaveChip />
          <button onClick={() => updateSettings({ sound: !s.sound })} aria-label={s.sound ? 'Mute' : 'Unmute'} title="Sound (M)">
            {s.sound ? '🔊' : '🔇'}
          </button>
          <button class={s.showOil ? 'on' : ''} onClick={() => updateSettings({ showOil: !s.showOil })} title="Show oil (O)">
            Oil
          </button>
          <button onClick={() => navigate('help')} title="How to play">
            ?
          </button>
          <button onClick={() => navigate('menu')} title="Quit to menu">
            ✕
          </button>
        </div>
      </div>
      {(phase === 'aiming' || phase === 'swinging') && <AimPanel ctl={ctl} match={match} />}
      <ShotInfo />
      <Celebration />
      {phase !== 'over' && (
        <div class="hud-bottom">
          {(phase === 'aiming' || phase === 'swinging') && <Meter />}
          <button class="bowl" onPointerDown={(e) => (e.preventDefault(), ctl.press())}>
            {phase === 'aiming' ? 'Bowl' : phase === 'swinging' ? (game.meter.value.phase === 'power' ? 'Power' : 'Release') : 'Next'}
          </button>
          <div class="prompt">{PROMPTS[phase]}</div>
        </div>
      )}
      {phase === 'over' && <Results match={match} onAgain={onAgain} onMenu={() => navigate('menu')} />}
    </div>
  );
}
