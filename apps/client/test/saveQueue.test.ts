import { describe, expect, it } from 'vitest';
import type { ShotRecord } from '@pinaction/core';
import { SaveQueue, type Op, type QueueState, type SendResult } from '../src/net/saveQueue';

const record: ShotRecord = { standing: [], placements: [], gutter: false, track: [] };
const create = (localId: string): Op => ({ type: 'create', localId, body: { patternId: 'house-40', lane: 0, players: [] } });
const roll = (localId: string, seq: number): Op => ({ type: 'roll', localId, body: { seq, record } });

/** A fake server and storage. `responses` decides what each send returns. */
function setup(responses: (op: Op, serverId?: string) => SendResult = () => ({ ok: true })) {
  let stored: QueueState | null = null;
  const sent: string[] = [];
  let n = 0;
  const deps = {
    send: async (op: Op, serverId?: string) => {
      sent.push(`${op.type}:${op.localId}${op.type === 'roll' ? `#${op.body.seq}` : ''}@${serverId ?? '-'}`);
      const r = responses(op, serverId);
      return op.type === 'create' && 'ok' in r ? { ok: true as const, serverId: `srv-${++n}` } : r;
    },
    load: () => (stored ? structuredClone(stored) : null),
    save: (s: QueueState) => (stored = structuredClone(s)),
  };
  return { deps, sent, stored: () => stored };
}

describe('save queue', () => {
  it('creates the game first, then sends its balls in order with the server id', async () => {
    const t = setup();
    const q = new SaveQueue(t.deps);
    q.push(create('a'));
    q.push(roll('a', 0));
    q.push(roll('a', 1));
    await q.flush();
    expect(t.sent).toEqual(['create:a@-', 'roll:a#0@srv-1', 'roll:a#1@srv-1']);
    expect(q.pending).toBe(0);
    expect(q.serverId('a')).toBe('srv-1');
  });

  it('keeps everything when offline and sends it once back online', async () => {
    let online = false;
    const t = setup(() => (online ? { ok: true } : { retry: true, reason: 'offline' }));
    const q = new SaveQueue(t.deps);
    q.push(create('a'));
    q.push(roll('a', 0));
    await q.flush();
    expect(q.pending).toBe(2);
    expect(q.lastError).toBe('offline');
    online = true;
    await q.flush();
    expect(q.pending).toBe(0);
  });

  it('survives a page reload: a new queue picks up the stored operations', async () => {
    const t = setup(() => ({ retry: true, reason: 'offline' }));
    const q1 = new SaveQueue(t.deps);
    q1.push(create('a'));
    q1.push(roll('a', 0));
    await q1.flush();
    const t2 = {
      ...t.deps,
      send: async (op: Op) => (op.type === 'create' ? { ok: true as const, serverId: 'srv-9' } : { ok: true as const }),
    };
    const q2 = new SaveQueue(t2);
    expect(q2.pending).toBe(2);
    await q2.flush();
    expect(q2.pending).toBe(0);
    expect(q2.serverId('a')).toBe('srv-9');
  });

  it('treats thrown errors as temporary', async () => {
    const q = new SaveQueue({ ...setup().deps, send: async () => Promise.reject(new Error('boom')) });
    q.push(create('a'));
    await q.flush();
    expect(q.pending).toBe(1);
    expect(q.lastError).toBe('boom');
  });

  it('drops a refused game without blocking other games', async () => {
    const t = setup((op) => (op.type === 'roll' && op.localId === 'a' ? { reject: 'impossible ball' } : { ok: true }));
    const q = new SaveQueue(t.deps);
    q.push(create('a'));
    q.push(roll('a', 0));
    q.push(roll('a', 1));
    q.push(create('b'));
    q.push(roll('b', 0));
    await q.flush();
    expect(q.pending).toBe(0);
    expect(q.failure('a')).toBe('impossible ball');
    expect(t.sent).toEqual(['create:a@-', 'roll:a#0@srv-1', 'create:b@-', 'roll:b#0@srv-2']);
    // Later balls for a refused game are ignored.
    q.push(roll('a', 2));
    expect(q.pending).toBe(0);
  });

  it('sends balls for a resumed game straight to its existing server id', async () => {
    const t = setup();
    const q = new SaveQueue(t.deps);
    q.adopt('a', 'existing');
    q.push(roll('a', 5));
    await q.flush();
    expect(t.sent).toEqual(['roll:a#5@existing']);
  });

  it('does not send two flushes at once', async () => {
    let calls = 0;
    const q = new SaveQueue({
      ...setup().deps,
      send: async (op) => {
        calls++;
        await new Promise((r) => setTimeout(r, 5));
        return op.type === 'create' ? { ok: true, serverId: 's' } : { ok: true };
      },
    });
    q.push(create('a'));
    await Promise.all([q.flush(), q.flush(), q.flush()]);
    expect(calls).toBe(1);
  });

  it("reports games where the server kept a different result, and counts what's still to send per game", async () => {
    const t = setup((op) => (op.type === 'roll' && op.body.seq === 1 ? { ok: true, corrected: true } : { ok: true }));
    const corrected: string[] = [];
    const q = new SaveQueue({ ...t.deps, onCorrected: (id) => corrected.push(id) });
    q.push(create('a'));
    q.push(roll('a', 0));
    q.push(roll('a', 1));
    q.push(create('b'));
    expect(q.pendingFor('a')).toBeGreaterThan(0);
    await q.flush();
    expect(corrected).toEqual(['a']);
    expect(q.pendingFor('a')).toBe(0);
  });
});
