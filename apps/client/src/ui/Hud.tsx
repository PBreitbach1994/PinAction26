import { game, type GameController } from '../game/controller';
import { LiveSession } from '../game/session';
import { settings, updateSettings } from '../settings';
import { AimPanel } from './AimPanel';
import { SaveChip } from './AccountBar';
import { Celebration } from './Celebration';
import { Meter } from './Meter';
import { navigate } from './nav';
import { Results } from './Results';
import { Scoreboard } from './Scoreboard';
import { ChallengeBoard, ChallengeResults } from './ChallengeBoard';
import { ShotInfo } from './ShotInfo';
import { OilMap } from './OilMap';
import { useState } from 'preact/hooks';

const PROMPTS: Record<string, string> = {
  aiming: 'Line up, then press Bowl',
  waiting: '',
  swinging: 'Press to set power… then again on the release line',
  rolling: 'Press to fast-forward',
  result: '',
  over: '',
};

export function Hud({ ctl, onAgain, againLabel }: { ctl: GameController; onAgain: () => void; againLabel: string }) {
  // Reading the version subscribes this component to match changes.
  const version = game.version.value;
  const [showMap, setShowMap] = useState(false);
  const session = ctl.session;
  if (!session) return null;
  const match = ctl.match;
  const replay = session instanceof LiveSession && session.replay;
  const phase = game.phase.value;
  const s = settings.value;
  return (
    <div class="hud" data-version={version}>
      <div class="hud-top">
        {match ? <Scoreboard match={match} /> : <ChallengeBoard />}
        <div class="hud-buttons">
          <SaveChip show={!!match} />
          <button onClick={() => updateSettings({ sound: !s.sound })} aria-label={s.sound ? 'Mute' : 'Unmute'} title="Sound (M)">
            {s.sound ? '🔊' : '🔇'}
          </button>
          <button class={s.showOil ? 'on' : ''} onClick={() => updateSettings({ showOil: !s.showOil })} title="Show oil (O)">
            Oil
          </button>
          <button class={showMap ? 'on' : ''} onClick={() => setShowMap(!showMap)} title="Oil map">
            Map
          </button>
          <button onClick={() => navigate('help')} title="How to play">
            ?
          </button>
          <button onClick={() => navigate('menu')} title="Quit to menu">
            ✕
          </button>
        </div>
      </div>
      {showMap && <OilMap lanes={ctl.oilLanes()} version={version} onClose={() => setShowMap(false)} />}
      {game.notice.value && (
        <div class="notice" role="status">
          <span>{game.notice.value}</span>
          <button onClick={() => (game.notice.value = null)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}
      {(phase === 'aiming' || phase === 'swinging') && <AimPanel ctl={ctl} />}
      <ShotInfo />
      <Celebration />
      {phase !== 'over' && (
        <div class="hud-bottom">
          {(phase === 'aiming' || phase === 'swinging') && <Meter />}
          {phase !== 'waiting' && (
            <button class="bowl" onPointerDown={(e) => (e.preventDefault(), ctl.press())}>
              {phase === 'aiming' ? 'Bowl' : phase === 'swinging' ? (game.meter.value.phase === 'power' ? 'Power' : 'Release') : 'Next'}
            </button>
          )}
          <div class="prompt">
            {replay
              ? phase === 'waiting' && ctl.replayFinished
                ? 'End of the replay (the game was still in progress).'
                : 'Replay: press to fast-forward'
              : phase === 'waiting'
                ? `Waiting for ${session.players[session.currentIndex]?.name ?? 'the next bowler'}…`
                : PROMPTS[phase]}
          </div>
        </div>
      )}
      {phase === 'over' && match && <Results match={match} onAgain={onAgain} againLabel={againLabel} onMenu={() => navigate('menu')} />}
      {phase === 'over' && !match && <ChallengeResults onAgain={onAgain} onMenu={() => navigate('challenges')} />}
    </div>
  );
}
