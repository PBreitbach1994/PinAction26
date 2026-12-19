import { signal } from '@preact/signals';
import type { BowlerLook, Release, ShotAnalysis, ShotRecord, ThrowParams } from '@pinaction/core';

/**
 * The connection to a live room. One WebSocket to /api/live; the server sends
 * room snapshots, the shot history on joining, and each shot as it happens.
 * If the connection drops while in a room it reconnects and rejoins.
 */

export interface LiveSeat {
  name: string;
  styleId: string;
  hand: 'right' | 'left';
  ballId: string;
  connected: boolean;
  isHost: boolean;
  isYou: boolean;
  look?: BowlerLook;
}

export interface LiveRoom {
  code: string;
  /** I'm watching, not bowling. */
  watching?: boolean;
  /** How many people are watching. */
  watchers?: number;
  status: 'lobby' | 'playing' | 'over';
  patternId: string;
  lane: number;
  /** Alternate between `lane` and `lane + 1` each frame. */
  pair?: boolean;
  gameId: string | null;
  seats: LiveSeat[];
  current: number | null;
  seq: number;
}

export interface LiveShot {
  seq: number;
  seat: number;
  throw: ThrowParams | null;
  record: ShotRecord;
  analysis: Partial<ShotAnalysis> | null;
  forfeit?: boolean;
  /** The server's replay differed from the thrower's device; `record` is the server's. */
  corrected?: boolean;
}

export interface Setup {
  styleId: string;
  hand: 'right' | 'left';
  ballId: string;
  /** The bowler's own measured release, if entered. */
  release?: Release | null;
  look?: BowlerLook;
}

export const liveRoom = signal<LiveRoom | null>(null);
export const liveStatus = signal<'idle' | 'connecting' | 'open' | 'reconnecting'>('idle');
export const liveError = signal<string | null>(null);

type Listener = { onHistory?: (shots: LiveShot[]) => void; onShot?: (shot: LiveShot) => void };

class LiveClient {
  private ws: WebSocket | null = null;
  private listeners: Listener = {};
  private pending: unknown[] = [];
  /** To rejoin after a dropped connection. */
  private rejoin: { code: string; setup: Setup } | { code: string; watch: true } | null = null;
  private retry = 0;
  private closing = false;

  on(l: Listener) {
    this.listeners = l;
  }

  private url() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${location.host}/api/live`;
  }

  private connect() {
    if (this.ws && this.ws.readyState <= 1) return;
    this.closing = false;
    liveStatus.value = this.rejoin ? 'reconnecting' : 'connecting';
    const ws = new WebSocket(this.url());
    this.ws = ws;
    ws.onopen = () => {
      liveStatus.value = 'open';
      this.retry = 0;
      if (this.rejoin)
        ws.send(JSON.stringify('watch' in this.rejoin ? { t: 'watch', code: this.rejoin.code } : { t: 'join', ...this.rejoin }));
      for (const m of this.pending.splice(0)) ws.send(JSON.stringify(m));
    };
    ws.onmessage = (e) => this.receive(JSON.parse(String(e.data)));
    ws.onclose = () => {
      this.ws = null;
      if (this.closing || !this.rejoin) {
        liveStatus.value = 'idle';
        return;
      }
      // Lost the connection mid-room: try again with back-off.
      liveStatus.value = 'reconnecting';
      const delay = Math.min(10_000, 500 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }

  private receive(m: { t: string; [k: string]: unknown }) {
    if (m.t === 'room') {
      const room = m.room as LiveRoom;
      liveRoom.value = room;
      liveError.value = null;
      const me = room.seats.find((s) => s.isYou);
      if (me && this.rejoin) this.rejoin.code = room.code;
    } else if (m.t === 'history') this.listeners.onHistory?.(m.shots as LiveShot[]);
    else if (m.t === 'shot') this.listeners.onShot?.(m.shot as LiveShot);
    else if (m.t === 'error') liveError.value = String(m.message);
  }

  private send(m: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
    else {
      this.pending.push(m);
      this.connect();
    }
  }

  create(patternId: string, lane: number, setup: Setup, pair = false) {
    this.rejoin = { code: '', setup };
    this.send({ t: 'create', patternId, lane, pair, setup });
  }

  join(code: string, setup: Setup) {
    this.rejoin = { code: code.trim().toUpperCase(), setup };
    this.send({ t: 'join', code: code.trim().toUpperCase(), setup });
  }

  /** Watch a game in progress (see every ball; can't bowl). */
  watch(code: string) {
    const c = code.trim().toUpperCase();
    this.rejoin = { code: c, watch: true };
    this.send({ t: 'watch', code: c });
  }

  start() {
    this.send({ t: 'start' });
  }

  shot(seq: number, thrown: ThrowParams, record: ShotRecord, analysis: ShotAnalysis) {
    this.send({ t: 'shot', seq, throw: thrown, record, analysis: { ...analysis } });
  }

  leave() {
    this.rejoin = null;
    this.closing = true;
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'leave' }));
    this.ws?.close();
    liveRoom.value = null;
    liveStatus.value = 'idle';
  }
}

export const live = new LiveClient();
