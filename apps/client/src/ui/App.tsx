import { useEffect } from 'preact/hooks';
import { centerForEvent, getEvent, type ChallengeDef } from '@pinaction/core';
import { GameController } from '../game/controller';
import { account, signedInUser } from '../net/account';
import { api, type Career as CareerData, type Duel, type GameDetail, type Replay } from '../net/api';
import { BallWall } from './BallWall';
import { Career } from './Career';
import { Challenges } from './Challenges';
import { onlineBowler } from '../net/onlineBowler';
import { mySetup, Online } from './Online';
import { live, liveRoom } from '../net/live';
import { loadLocalGame } from '../net/localGame';
import { settings, type SetupPlayer } from '../settings';
import { Admin } from './Admin';
import { History } from './History';
import { Profile } from './Profile';
import { Help } from './Help';
import { Hud } from './Hud';
import { Menu } from './Menu';
import { navigate, screen, type Screen as NavScreen } from './nav';
import { SettingsScreen } from './SettingsScreen';
import { watchGame } from './watch';
import { Records } from './Records';
import { LookEditor } from './LookEditor';
import { pairOf, Setup } from './Setup';

/** What the results screen's main button does: repeat the last game or challenge, or go back to the career. */
const again = { run: () => navigate('setup'), label: 'Bowl again' };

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
  const start = (players: SetupPlayer[], patternId: string, lane: number) => {
    const saved = loadLocalGame();
    if (saved) {
      if (!window.confirm('Start a new game? Your unfinished game will be marked as abandoned.')) return;
      GameController.abandonSaved(saved);
    }
    const user = signedInUser();
    ctl.setCenter(settings.value.centerId);
    ctl.start(
      players.map((p) => ({ ...p, isMe: !!user && !!p.isMe })),
      patternId,
      {
        save: true,
        upload: !!user,
        // A pair is the lane and its neighbour, starting on the odd one.
        lane: lane && settings.value.pair ? pairOf(lane) : lane,
        pair: !!lane && settings.value.pair,
      },
    );
    again.run = () => start(settings.value.players, settings.value.patternId, settings.value.lane);
    again.label = 'Bowl again';
    navigate('game');
  };

  const playChallenge = (def: ChallengeDef) => {
    const me = settings.value.players.find((p) => p.isMe) ?? settings.value.players[0];
    ctl.setCenter(settings.value.centerId);
    ctl.startChallenge(def, { ...me, isMe: true }, !!signedInUser());
    again.run = () => playChallenge(def);
    again.label = 'Try again';
    navigate('game');
  };

  /** Starts or continues a career event game: the server's game, the career bowler and bag. */
  const bowlCareer = async (gameId: string, career: CareerData) => {
    const saved = loadLocalGame();
    if (saved && !saved.synced) {
      if (!window.confirm('Start your event game? Your unfinished quick game will be marked as abandoned.')) return;
      GameController.abandonSaved(saved);
    }
    const detail = await api.game(gameId);
    // Each event is held at its own center.
    const event = career.entry ? getEvent(career.entry.eventId) : undefined;
    ctl.setCenter(event ? centerForEvent(event.id, event.tier).id : settings.value.centerId);
    ctl.resumeFromServer(detail, {
      players: [
        {
          isMe: true,
          bowler: career.bowler,
          // Under contract, only the company's balls can be thrown in events.
          bag: career.arsenal
            .filter((b) => b.allowed !== false)
            .map((b) => ({ ballId: b.ballId, layout: b.layout, grit: b.wornGrit, soak: b.soak })),
          ballId: career.arsenal.find((b) => b.allowed !== false)?.ballId,
          // Your career shoes, with the soles and heels you own for them.
          footwear: career.state.shoes?.wearing,
          shoeParts: career.state.shoes?.owned.find((o) => o.shoeId === career.state.shoes?.wearing.shoeId),
          // Switching soles or heels mid-game keeps the setup on your career shoes.
          onFootwear: (f) => void api.wearShoes(f).catch(() => {}),
        },
      ],
      // Each event game is on its own lane (set by the server).
    });
    again.run = () => navigate('career');
    again.label = 'Back to career';
    navigate('game');
  };
  /** Bowls (or continues) my game in a duel, league or tournament: the server owns the game. */
  const bowlServerGame = async (getGameId: () => Promise<string>, backLabel: string) => {
    const saved = loadLocalGame();
    if (saved && !saved.synced) {
      if (!window.confirm('Bowl this game? Your unfinished quick game will be marked as abandoned.')) return;
      GameController.abandonSaved(saved);
    }
    let id: string;
    try {
      id = await getGameId();
    } catch (e) {
      window.alert((e as Error).message);
      return;
    }
    ctl.setCenter(settings.value.centerId);
    // The game's player (style, hand, release) comes from the server; the bag from who you bowl as online.
    ctl.resumeFromServer(await api.game(id), { players: [{ isMe: true, bag: onlineBowler().bag }] });
    again.run = () => navigate('online');
    again.label = backLabel;
    navigate('game');
  };
  const bowlDuel = (d: Duel) =>
    bowlServerGame(() => (d.me.gameId ? Promise.resolve(d.me.gameId) : api.duelGame(d.id, mySetup())), 'Back to duels');

  const resume = () => {
    const saved = loadLocalGame();
    if (!saved) return;
    ctl.setCenter(settings.value.centerId);
    ctl.resume(saved);
    const career = saved.players.some((p) => p.bowler);
    again.run = career ? () => navigate('career') : () => navigate('setup');
    again.label = career ? 'Back to career' : 'New game';
    navigate('game');
  };
  /** Watches a saved game again (from History, an honor, or a shared #replay= link). */
  const watchReplay = async (gameId: string, back: NavScreen = screen.value === 'game' ? 'menu' : screen.value) => {
    let r: Replay;
    try {
      r = await api.replay(gameId);
    } catch (e) {
      window.alert((e as Error).message);
      return;
    }
    ctl.setCenter(settings.value.centerId);
    ctl.startReplay(r);
    again.run = () => navigate(back);
    again.label = 'Back';
    navigate('game');
  };
  watchGame.open = (id) => void watchReplay(id);
  // From a notification: #online opens the Online screen (also sent by the service worker to an open tab).
  useEffect(() => {
    const go = (url: string) => {
      if (new URL(url, location.href).hash === '#online' && account.value.status === 'signed-in') {
        history.replaceState(null, '', location.pathname);
        navigate('online');
      }
    };
    go(location.href);
    const onMessage = (e: MessageEvent<{ type?: string; url?: string }>) => e.data?.type === 'open' && e.data.url && go(e.data.url);
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, [account.value.status]);
  // A shared replay link: #replay=<game id>, once signed in.
  useEffect(() => {
    const m = /^#replay=([0-9a-f-]{36})$/.exec(location.hash);
    if (!m || account.value.status !== 'signed-in') return;
    history.replaceState(null, '', location.pathname);
    void watchReplay(m[1], 'menu');
  }, [account.value.status]);

  const continueFromServer = (g: GameDetail) => {
    ctl.resumeFromServer(g);
    navigate('game');
  };

  return (
    <>
      {s === 'menu' && <Menu onResume={resume} onRejoin={liveRoom.value?.status === 'playing' ? () => navigate('game') : undefined} />}
      {s === 'setup' && <Setup onStart={start} />}
      {s === 'settings' && <SettingsScreen />}
      {s === 'help' && <Help />}
      {s === 'records' && <Records />}
      {s === 'look' && <LookEditor />}
      {s === 'profile' && <Profile onWatch={(id) => void watchReplay(id)} />}
      {s === 'admin' && <Admin />}
      {s === 'history' && <History onContinue={continueFromServer} onWatch={(id) => void watchReplay(id)} />}
      {s === 'balls' && (
        <BallWall
          onClose={() => navigate('menu')}
          note="Every ball in the game, with the maker's published specs. Use them in Play (add them to a bowler's bag)."
        />
      )}
      {s === 'career' && <Career onBowl={(id, c) => void bowlCareer(id, c)} />}
      {s === 'challenges' && <Challenges onPlay={playChallenge} />}
      {s === 'online' && <Online onBowlDuel={(d) => void bowlDuel(d)} onBowl={(r) => void bowlServerGame(r.getGameId, r.backLabel)} />}
      {s === 'game' && (
        <Hud
          ctl={ctl}
          onAgain={() => (ctl.session?.kind === 'live' ? (live.leave(), navigate('online')) : again.run())}
          againLabel={ctl.session?.kind === 'live' ? 'Back to online' : again.label}
        />
      )}
    </>
  );
}
