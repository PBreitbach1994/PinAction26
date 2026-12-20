import { render } from 'preact';
import { effect, signal } from '@preact/signals';
import { initPhysics } from '@pinaction/core';
import { LaneScene } from './render/laneScene';
import { GameController, game } from './game/controller';
import { App } from './ui/App';
import { navigate, screen } from './ui/nav';
import { settings, updateSettings } from './settings';
import { onlineBowler, playBowler } from './net/onlineBowler';
import { sound } from './audio';
import { refreshAccount, startSync } from './net/account';
import { live, liveRoom, type LiveShot } from './net/live';
import { setUpApp } from './net/install';
import { Governor, isSoftwareRenderer } from './render/governor';
import './styles.css';

const controller = signal<GameController | null>(null);
const error = signal<string | null>(null);

function Root() {
  return <App ctl={controller.value} error={error.value} />;
}
render(<Root />, document.getElementById('ui')!);
setUpApp();

let governor = new Governor('auto');
let governorFor: string | null = null;
let toldLow = false;

async function boot() {
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  const R = await initPhysics();
  const scene = new LaneScene(canvas);
  // Drawing without the graphics card (acceleration off in the browser) is many times slower: say so, and start on Low.
  const gpu = scene.gpuName();
  if (isSoftwareRenderer(gpu) && !navigator.webdriver) {
    if (settings.value.quality === 'auto') governor = new Governor('low');
    governorFor = settings.value.quality;
    game.notice.value =
      "Your browser is drawing the game without the graphics card, which makes it slow. Turn on hardware acceleration (Chrome/Edge: Settings > System > 'Use graphics acceleration when available'), then restart the browser.";
  }
  scene.setCenter(settings.value.centerId);
  const ctl = new GameController(R, scene);

  const resize = () => scene.resize(window.innerWidth, window.innerHeight);
  window.addEventListener('resize', resize);
  resize();

  effect(() => {
    const s = settings.value;
    sound.setEnabled(s.sound, s.volume);
    // A new graphics choice starts the governor again; other settings leave it where it is.
    if (s.quality !== governorFor) {
      governorFor = s.quality;
      governor = new Governor(s.quality);
    }
    const step = governor.current;
    scene.setQuality(step.quality, step.scale);
    scene.setBowlerVisible(s.showBowler);
    ctl.refreshView();
  });

  // A fresh rack on screen behind the menu (not a saved game).
  ctl.start(settings.value.players, settings.value.patternId, { save: false, upload: false });
  startSync();
  void refreshAccount();

  let last = performance.now();
  // Behind the menus the lane is barely visible: redraw it about once a second
  // instead of every frame (the game itself keeps running).
  let lastDraw = 0;
  const loop = (now: number) => {
    const draw = screen.value === 'game' || now - lastDraw > 1000;
    // Too slow while bowling? Step the graphics down (see render/governor.ts).
    const change = governor.frame(now - last, screen.value === 'game');
    if (change) {
      scene.setQuality(change.quality, change.scale);
      if (change.quality === 'low' && settings.value.quality === 'auto' && !toldLow) {
        toldLow = true;
        game.notice.value = 'Graphics lowered to keep the game smooth on this device (Settings > Graphics to change).';
      }
    }
    ctl.frame((now - last) / 1000, draw);
    if (draw) lastDraw = now;
    last = now;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  // Clicking the lane counts as a press while playing.
  canvas.addEventListener('pointerdown', () => {
    if (screen.value === 'game') ctl.press();
  });
  window.addEventListener('keydown', (e) => onKey(e, ctl));
  // Any interaction unlocks audio (browser autoplay rules).
  window.addEventListener('pointerdown', () => sound.unlock(), { once: true });

  if (new URLSearchParams(location.search).has('debug'))
    (window as unknown as { __pinaction: unknown }).__pinaction = { info: () => ctl.debugInfo(), scene };
  // Live games: other bowlers' shots go to the controller, and the game starts
  // on every device when the host starts it (or straight away on rejoining).
  let history: LiveShot[] = [];
  let startedRoom: string | null = null;
  live.on({ onHistory: (shots) => (history = shots), onShot: (shot) => ctl.receiveShot(shot) });
  effect(() => {
    const room = liveRoom.value;
    if (!room) {
      startedRoom = null;
      return;
    }
    if (room.status === 'lobby' || startedRoom === room.code) return;
    startedRoom = room.code;
    const me = playBowler();
    const b = onlineBowler();
    ctl.setCenter(settings.value.centerId);
    ctl.startLive(room, history, { ...me, ...b, isMe: true });
    history = [];
    navigate('game');
  });

  controller.value = ctl;
  navigate('menu');
}

function onKey(e: KeyboardEvent, ctl: GameController) {
  if (screen.value !== 'game' || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  const match = ctl.match;
  if (!match) return;
  // Screen-left is a higher board for a right-hander, a lower one for a left-hander.
  const left = match.currentPlayer.setup.hand === 'right' ? 1 : -1;
  const a = game.aim.value;
  const fine = e.shiftKey ? 0.5 : 1;
  const key = e.key.toLowerCase();
  const handled = true;
  if (key === ' ' || key === 'enter') {
    if (!e.repeat) ctl.press();
  } else if (key === 'a') ctl.adjustAim({ laydownBoard: a.laydownBoard + left * fine });
  else if (key === 'd') ctl.adjustAim({ laydownBoard: a.laydownBoard - left * fine });
  else if (key === 'arrowleft') ctl.adjustAim({ targetBoard: a.targetBoard + left * 0.5 });
  else if (key === 'arrowright') ctl.adjustAim({ targetBoard: a.targetBoard - left * 0.5 });
  else if (key === 'c') ctl.suggestLine();
  else if (key === 'o') updateSettings({ showOil: !settings.value.showOil });
  else if (key === 'm') updateSettings({ sound: !settings.value.sound });
  else if (key === 'escape') navigate('menu');
  else return;
  if (handled) e.preventDefault();
}

boot().catch((err: unknown) => {
  console.error(err);
  error.value = err instanceof Error ? err.message : String(err);
});
