import type { NewGame, RollBody } from './api';

/**
 * Uploads games to the server in order, surviving page reloads and network
 * drops. Each operation is written to storage before it is sent, and removed
 * only once the server has accepted it, so nothing is lost: at worst a ball
 * is sent twice, which the server recognises as a duplicate.
 *
 * Games are identified locally until the server assigns an id.
 */
export type Op =
  | { type: 'create'; localId: string; body: NewGame }
  | { type: 'roll'; localId: string; body: RollBody }
  | { type: 'abandon'; localId: string };

export interface QueueState {
  ops: Op[];
  /** Local game id -> server game id. */
  serverIds: Record<string, string>;
  /** Games the server refused, with the reason (their remaining ops are dropped). */
  failed: Record<string, string>;
}

/**
 * Result of sending one operation. `corrected`: the server replayed the
 * ball's physics and its result differed from this device's (it keeps its own).
 */
export type SendResult = { ok: true; serverId?: string; corrected?: boolean } | { retry: true; reason: string } | { reject: string };

export interface QueueDeps {
  send: (op: Op, serverId: string | undefined) => Promise<SendResult>;
  load: () => QueueState | null;
  save: (s: QueueState) => void;
  /** Called after each change (for "saving…" indicators). */
  onChange?: (s: QueueState, lastError: string | null) => void;
  /** The server saved a different result for a ball of this game than the device showed. */
  onCorrected?: (localId: string) => void;
}

export const emptyState = (): QueueState => ({ ops: [], serverIds: {}, failed: {} });

export class SaveQueue {
  private state: QueueState;
  private flushing: Promise<void> | null = null;
  lastError: string | null = null;

  constructor(private deps: QueueDeps) {
    this.state = deps.load() ?? emptyState();
  }

  get pending(): number {
    return this.state.ops.length;
  }

  serverId(localId: string): string | undefined {
    return this.state.serverIds[localId];
  }

  /** Operations still waiting to be sent for a game. */
  pendingFor(localId: string): number {
    return this.state.ops.filter((o) => o.localId === localId).length;
  }

  failure(localId: string): string | undefined {
    return this.state.failed[localId];
  }

  /** Links a local game to a game that already exists on the server (resuming). */
  adopt(localId: string, serverId: string) {
    this.state.serverIds[localId] = serverId;
    this.commit();
  }

  push(op: Op) {
    if (this.state.failed[op.localId]) return;
    this.state.ops.push(op);
    this.commit();
    void this.flush();
  }

  private commit() {
    this.deps.save(this.state);
    this.deps.onChange?.(this.state, this.lastError);
  }

  /** Sends everything that can be sent now. Returns when done or blocked. */
  flush(): Promise<void> {
    if (!this.flushing) this.flushing = this.run().finally(() => (this.flushing = null));
    return this.flushing;
  }

  private async run() {
    while (this.state.ops.length) {
      const op = this.state.ops[0];
      const serverId = this.state.serverIds[op.localId];
      if (op.type !== 'create' && !serverId) {
        // Its game was never created (refused, or created elsewhere and lost): drop it.
        this.dropGame(op.localId, this.state.failed[op.localId] ?? 'game was not saved');
        continue;
      }
      let result: SendResult;
      try {
        result = await this.deps.send(op, serverId);
      } catch (err) {
        result = { retry: true, reason: (err as Error).message };
      }
      if ('ok' in result) {
        if (op.type === 'create' && result.serverId) this.state.serverIds[op.localId] = result.serverId;
        this.state.ops.shift();
        this.lastError = null;
        this.commit();
        if (result.corrected) this.deps.onCorrected?.(op.localId);
      } else if ('retry' in result) {
        this.lastError = result.reason;
        this.commit();
        return; // try again later
      } else {
        this.lastError = result.reject;
        this.dropGame(op.localId, result.reject);
      }
    }
  }

  private dropGame(localId: string, reason: string) {
    this.state.failed[localId] = reason;
    this.state.ops = this.state.ops.filter((o) => o.localId !== localId);
    this.commit();
  }
}
