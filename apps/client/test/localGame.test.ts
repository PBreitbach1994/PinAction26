import { describe, expect, it } from 'vitest';
import { loadLocalGame, saveLocalGame, type LocalGame } from '../src/net/localGame';

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

const game: LocalGame = {
  localId: 'x',
  patternId: 'house-40',
  players: [{ name: 'A', styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers: false, isMe: true }],
  records: [{ standing: [10], placements: [{ num: 10, x: 0.45, z: -19 }], gutter: false, track: [] }],
  synced: true,
  startedAt: '2026-01-01T00:00:00Z',
};

describe('local game', () => {
  it('round-trips through storage and can be cleared', () => {
    const s = memoryStorage();
    saveLocalGame(game, s);
    expect(loadLocalGame(s)).toEqual(game);
    saveLocalGame(null, s);
    expect(loadLocalGame(s)).toBeNull();
  });

  it('ignores corrupt data', () => {
    const s = memoryStorage();
    s.setItem('pinaction26.currentGame.v1', '{"records": 5}');
    expect(loadLocalGame(s)).toBeNull();
    s.setItem('pinaction26.currentGame.v1', 'nope');
    expect(loadLocalGame(s)).toBeNull();
  });
});
