import { randomInt } from 'node:crypto';
import { currentFrameIndex, getOilPattern, Match, totalScore, type BowlerLook, type PlayerSetup, type ShotRecord } from '@pinaction/core';
import { z } from 'zod';
import { transaction, type Pool } from './db';
import { addRollTrusted } from './repo';
import type { Replayer } from './replayer';
import { analysisSchema, lookSchema, ballId, hand, patternId, releaseSchema, shotRecordSchema, styleId, throwSchema } from './schemas';

/**
 * Live rooms: up to four bowlers, each on their own device, taking turns in
 * real time over a WebSocket.
 *
 * The bowler whose turn it is simulates the shot and sends the throw and its
 * result. The server checks it is their turn and that the result is legal
 * (the same core rules as every saved game), saves it, and sends it to
 * everyone; the others replay the throw so they see it happen. The server's
 * copy of the match is the truth.
 *
 * Rooms live in memory (one server); games are saved ball by ball like any
 * other game, so they appear in every bowler's history and stats.
 */

export const MAX_SEATS = 4;
/** People watching one room (not bowling). */
export const MAX_WATCHERS = 30;

/** Anything that can receive messages (a WebSocket, or a fake in tests). */
export interface Peer {
  send(data: string): void;
}

interface Seat {
  userId: string;
  name: string;
  setup: Omit<PlayerSetup, 'name' | 'bumpers'> & { look?: BowlerLook };
  peers: Set<Peer>;
}

export interface Shot {
  seq: number;
  seat: number;
  throw: unknown;
  record: ShotRecord;
  analysis: unknown;
  forfeit?: boolean;
  /** The server's replay disagreed with the thrower's device; `record` is the server's. */
  corrected?: boolean;
}

interface Room {
  code: string;
  patternId: string;
  lane: number;
  /** Alternate between `lane` and `lane + 1` each frame. */
  pair: boolean;
  status: 'lobby' | 'playing' | 'over';
  seats: Seat[];
  /** People watching, who see every ball but can't bowl. */
  watchers: Set<Peer>;
  match: Match | null;
  gameId: string | null;
  shots: Shot[];
  /** Serialises writes so balls are saved one at a time, in order. */
  queue: Promise<void>;
  forfeitTimer: ReturnType<typeof setTimeout> | null;
}

const setupSchema = z.object({ styleId, hand, ballId, release: releaseSchema.nullish(), look: lookSchema.optional() }).strict();
export const clientMessage = z.discriminatedUnion('t', [
  z
    .object({
      t: z.literal('create'),
      patternId,
      lane: z.number().int().min(0).max(24),
      pair: z.boolean().default(false),
      setup: setupSchema,
    })
    .strict()
    .refine((m) => !m.pair || (m.lane >= 1 && m.lane <= 23 && m.lane % 2 === 1), 'a lane pair starts on an odd lane'),
  z.object({ t: z.literal('join'), code: z.string().trim().toUpperCase().length(5), setup: setupSchema }).strict(),
  z.object({ t: z.literal('start') }).strict(),
  z
    .object({
      t: z.literal('shot'),
      seq: z.number().int().min(0).max(200),
      throw: throwSchema,
      record: shotRecordSchema,
      analysis: analysisSchema,
    })
    .strict(),
  z.object({ t: z.literal('watch'), code: z.string().trim().toUpperCase().length(5) }).strict(),
  z.object({ t: z.literal('leave') }).strict(),
]);
export type ClientMessage = z.infer<typeof clientMessage>;

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I

export class LiveRooms {
  private rooms = new Map<string, Room>();
  /** Which room each connected peer is in. */
  private peerRoom = new Map<Peer, string>();

  private closed = false;

  constructor(
    private pool: Pool,
    private opts: { forfeitAfterMs?: number; replayer?: Replayer } = {},
  ) {}

  private send(p: Peer, msg: unknown) {
    try {
      p.send(JSON.stringify(msg));
    } catch {
      // A closed socket; its close handler cleans up.
    }
  }

  private broadcast(room: Room, msg: unknown) {
    for (const s of room.seats) for (const p of s.peers) this.send(p, msg);
    for (const p of room.watchers) this.send(p, msg);
  }

  /** The room as each bowler (or, with no user, a watcher) sees it. */
  private snapshot(room: Room, forUser: string | null) {
    return {
      t: 'room',
      room: {
        code: room.code,
        watching: forUser === null,
        watchers: room.watchers.size,
        status: room.status,
        patternId: room.patternId,
        lane: room.lane,
        pair: room.pair,
        gameId: room.gameId,
        seats: room.seats.map((s, i) => ({
          name: s.name,
          ...s.setup,
          connected: s.peers.size > 0,
          isHost: i === 0,
          isYou: forUser !== null && s.userId === forUser,
        })),
        current: room.match && !room.match.isOver ? room.match.current : null,
        seq: room.shots.length,
      },
    };
  }

  private publish(room: Room) {
    for (const s of room.seats) for (const p of s.peers) this.send(p, this.snapshot(room, s.userId));
    if (room.watchers.size) {
      const view = this.snapshot(room, null);
      for (const p of room.watchers) this.send(p, view);
    }
  }

  /** Games in progress that anyone signed in can watch. */
  list() {
    return [...this.rooms.values()]
      .filter((r) => r.status === 'playing' && r.match)
      .map((r) => ({
        code: r.code,
        patternId: r.patternId,
        lane: r.lane,
        bowlers: r.seats.map((s, i) => ({ name: s.name, score: totalScore(r.match!.players[i].game) })),
        frame: Math.min(10, currentFrameIndex(r.match!.currentPlayer.game) + 1),
        watchers: r.watchers.size,
      }));
  }

  private newCode(): string {
    for (;;) {
      const code = Array.from({ length: 5 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
      if (!this.rooms.has(code)) return code;
    }
  }

  private error(p: Peer, message: string) {
    this.send(p, { t: 'error', message });
  }

  /** Handles one message from a signed-in bowler. */
  async handle(peer: Peer, user: { id: string; name: string }, raw: unknown) {
    const parsed = clientMessage.safeParse(raw);
    if (!parsed.success) return this.error(peer, 'Invalid message');
    const msg = parsed.data;
    const code = this.peerRoom.get(peer);
    const room = code ? this.rooms.get(code) : undefined;

    if (msg.t === 'create') {
      if (room) return this.error(peer, 'Leave your room first');
      const r: Room = {
        code: this.newCode(),
        patternId: msg.patternId,
        lane: msg.lane,
        pair: msg.pair,
        status: 'lobby',
        seats: [{ userId: user.id, name: user.name.slice(0, 16), setup: msg.setup, peers: new Set([peer]) }],
        watchers: new Set(),
        match: null,
        gameId: null,
        shots: [],
        queue: Promise.resolve(),
        forfeitTimer: null,
      };
      this.rooms.set(r.code, r);
      this.peerRoom.set(peer, r.code);
      return this.publish(r);
    }

    if (msg.t === 'watch') {
      const r = this.rooms.get(msg.code);
      if (!r) return this.error(peer, 'No room with that code');
      if (room) return this.error(peer, 'Leave your room first');
      if (r.status === 'lobby') return this.error(peer, "That game hasn't started yet");
      if (r.watchers.size >= MAX_WATCHERS) return this.error(peer, 'Too many people are watching that game');
      r.watchers.add(peer);
      this.peerRoom.set(peer, r.code);
      this.send(peer, { t: 'history', shots: r.shots });
      return this.publish(r);
    }

    if (msg.t === 'join') {
      const r = this.rooms.get(msg.code);
      if (!r) return this.error(peer, 'No room with that code');
      if (room && room !== r) return this.error(peer, 'Leave your room first');
      const seat = r.seats.find((s) => s.userId === user.id);
      if (seat) {
        // Rejoining (another tab, or after losing the connection).
        seat.peers.add(peer);
      } else {
        if (r.status !== 'lobby') return this.error(peer, 'That game has already started');
        if (r.seats.length >= MAX_SEATS) return this.error(peer, 'That room is full');
        r.seats.push({ userId: user.id, name: user.name.slice(0, 16), setup: msg.setup, peers: new Set([peer]) });
      }
      this.peerRoom.set(peer, r.code);
      // Catch up on everything bowled so far.
      this.send(peer, { t: 'history', shots: r.shots });
      this.publish(r);
      this.checkForfeit(r);
      return;
    }

    if (!room) return this.error(peer, 'Join a room first');
    if (room.watchers.has(peer)) {
      if (msg.t !== 'leave') return this.error(peer, "You're watching this game");
      this.peerRoom.delete(peer);
      room.watchers.delete(peer);
      return this.publish(room);
    }
    const seatIndex = room.seats.findIndex((s) => s.userId === user.id);

    if (msg.t === 'leave') return this.leave(peer, room, seatIndex);

    if (msg.t === 'start') {
      if (seatIndex !== 0) return this.error(peer, 'Only the host can start');
      if (room.status !== 'lobby') return this.error(peer, 'Already started');
      if (room.seats.length < 2) return this.error(peer, 'Wait for at least one more bowler');
      // The look is only for show: not part of the game.
      const players: PlayerSetup[] = room.seats.map(({ name, setup: { look: _look, ...setup } }) => ({ name, ...setup, bumpers: false }));
      room.gameId = await createLiveGame(this.pool, room, players);
      room.match = new Match(players, room.patternId, { pair: room.pair });
      room.status = 'playing';
      return this.publish(room);
    }

    if (msg.t === 'shot') {
      if (room.status !== 'playing' || !room.match) return this.error(peer, 'The game is not in progress');
      // One ball at a time, in order.
      room.queue = room.queue.then(() => this.shot(peer, room, seatIndex, msg));
      return room.queue;
    }
  }

  private async shot(peer: Peer, room: Room, seatIndex: number, msg: Extract<ClientMessage, { t: 'shot' }>) {
    const match = room.match!;
    if (match.isOver) return this.error(peer, 'The game is over');
    if (match.current !== seatIndex) return this.error(peer, "It isn't your turn");
    if (msg.seq !== room.shots.length) return this.error(peer, `Expected ball ${room.shots.length}`);
    await this.record(room, { seq: msg.seq, seat: seatIndex, throw: msg.throw, record: msg.record, analysis: msg.analysis }, peer);
  }

  /** Saves a ball (rules checked by the same code as every game), then tells everyone. */
  private async record(room: Room, shotIn: Shot, peer?: Peer) {
    let shot = shotIn;
    try {
      const saved = await addRollTrusted(
        this.pool,
        room.gameId!,
        {
          seq: shot.seq,
          record: shot.record,
          throw: shot.throw as never,
          analysis: shot.analysis as never,
        },
        this.opts.replayer,
      );
      // The server's replay is the result everyone sees (the thrower's device included).
      if (saved.corrected) shot = { ...shot, record: saved.record, corrected: true };
      room.match!.recordShotRecord(shot.record);
    } catch (err) {
      if (peer) this.error(peer, (err as Error).message);
      return;
    }
    room.shots.push(shot);
    if (room.match!.isOver) room.status = 'over';
    this.broadcast(room, { t: 'shot', shot });
    this.publish(room);
    this.checkForfeit(room);
  }

  /**
   * If it's the turn of someone who has gone (no connection), wait a while,
   * then count their balls as misses until it's someone else's turn, so the
   * others aren't stuck. They can rejoin at any time.
   */
  private checkForfeit(room: Room) {
    if (this.closed) return;
    if (room.forfeitTimer) clearTimeout(room.forfeitTimer);
    room.forfeitTimer = null;
    if (room.status !== 'playing' || !room.match) return;
    const seat = room.seats[room.match.current];
    if (seat.peers.size > 0) return;
    room.forfeitTimer = setTimeout(() => {
      room.forfeitTimer = null;
      room.queue = room.queue.then(() => this.forfeitOne(room));
    }, this.opts.forfeitAfterMs ?? 60_000);
  }

  private async forfeitOne(room: Room) {
    const m = room.match;
    if (!m || m.isOver || room.seats[m.current].peers.size > 0) return this.checkForfeit(room);
    const placements = m.placementsForNextBall();
    const record: ShotRecord = { standing: placements.map((p) => p.num), placements, gutter: false, track: [] };
    const before = room.shots.length;
    await this.record(room, { seq: room.shots.length, seat: m.current, throw: null, record, analysis: null, forfeit: true });
    // If saving failed (say the database is down), stop: retrying at once would
    // spin. The next connect or disconnect re-arms the timer.
    if (this.closed || room.shots.length === before) return;
    // record() re-arms the timer if the same absent bowler is still up; make the next one immediate.
    if (room.forfeitTimer && room.seats[m.current]?.peers.size === 0) {
      clearTimeout(room.forfeitTimer);
      room.queue = room.queue.then(() => this.forfeitOne(room));
    }
  }

  private leave(peer: Peer, room: Room, seatIndex: number) {
    this.peerRoom.delete(peer);
    const seat = room.seats[seatIndex];
    if (seat) {
      seat.peers.delete(peer);
      // In the lobby, leaving gives up the seat. Mid-game the seat stays (they can rejoin).
      if (room.status === 'lobby' && seat.peers.size === 0) room.seats.splice(seatIndex, 1);
    }
    if (room.seats.every((s) => s.peers.size === 0)) {
      if (room.forfeitTimer) clearTimeout(room.forfeitTimer);
      if (room.status !== 'playing') this.rooms.delete(room.code);
      else this.checkForfeit(room);
      return;
    }
    this.publish(room);
    this.checkForfeit(room);
  }

  /** A socket closed. */
  disconnected(peer: Peer, userId: string) {
    const code = this.peerRoom.get(peer);
    const room = code ? this.rooms.get(code) : undefined;
    if (!room) return;
    if (room.watchers.delete(peer)) {
      this.peerRoom.delete(peer);
      return this.publish(room);
    }
    this.leave(
      peer,
      room,
      room.seats.findIndex((s) => s.userId === userId),
    );
  }

  /** For tests and shutdown. */
  close() {
    this.closed = true;
    for (const r of this.rooms.values()) {
      if (r.forfeitTimer) clearTimeout(r.forfeitTimer);
      r.forfeitTimer = null;
    }
  }
}

async function createLiveGame(pool: Pool, room: Room, players: PlayerSetup[]): Promise<string> {
  if (getOilPattern(room.patternId).id !== room.patternId) throw new Error('Unknown pattern');
  return transaction(pool, async (c) => {
    const { rows } = await c.query<{ id: string }>(
      `insert into games (owner_id, pattern_id, live_room, lane, pair) values ($1, $2, $3, $4, $5) returning id`,
      [room.seats[0].userId, room.patternId, room.code, room.lane, room.pair],
    );
    for (const [slot, p] of players.entries()) {
      await c.query(
        `insert into game_players (game_id, slot, user_id, name, style_id, hand, ball_id, bumpers, release) values ($1, $2, $3, $4, $5, $6, $7, false, $8)`,
        [rows[0].id, slot, room.seats[slot].userId, p.name, p.styleId, p.hand, p.ballId, p.release ? JSON.stringify(p.release) : null],
      );
    }
    return rows[0].id;
  });
}
