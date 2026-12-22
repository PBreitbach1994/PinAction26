import { liveRoom } from '../net/live';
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
import { LiveField, OpponentRow } from './LiveField';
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
  const watching = session instanceof LiveSession && !session.replay && session.mySeat < 0;
  const watchers = session instanceof LiveSession && !session.replay ? (liveRoom.value?.watchers ?? 0) : 0;
  const phase = game.phase.value;
  const s = settings.value;
  return (
    <div class="hud" data-version={version}>
      <div class="hud-top">
        {match ? (
          <div class="hud-scores">
            <Scoreboard match={match}>
              <OpponentRow match={match} />
            </Scoreboard>
            <LiveField match={match} />
          </div>
        ) : (
          <ChallengeBoard />
        )}
        <div class="hud-buttons">
          <SaveChip show={!!match && !watching && !replay} />
          {watchers > 0 && (
            <span class="watchers-chip" title="People watching this game">
              👀 {watchers}
            </span>
          )}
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
      {showMap && <OilMap lanes={ctl.oilLanes()} version={version} traffic={match?.traffic} onClose={() => setShowMap(false)} />}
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
              : watching
                ? phase === 'rolling'
                  ? `Watching ${session.players[session.currentIndex]?.name ?? ''}: press to fast-forward`
                  : `Watching: ${session.players[session.currentIndex]?.name ?? 'the next bowler'} is up`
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
