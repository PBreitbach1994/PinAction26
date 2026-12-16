import { describe, expect, it } from 'vitest';
import { celebrationFor } from '../src/game/celebrations';

describe('celebrations', () => {
  it('picks the most exciting headline', () => {
    expect(celebrationFor(['strike', 'turkey'], 3, 10)?.title).toBe('TURKEY!');
    expect(celebrationFor(['strike', 'bagger'], 6, 10)?.title).toBe('6-BAGGER!');
    expect(celebrationFor(['strike', 'perfect'], 12, 10)?.title).toBe('PERFECT GAME!');
    expect(celebrationFor(['spare', 'split-converted'], 0, 2)?.title).toBe('SPLIT CONVERTED!');
  });

  it('is quiet for an ordinary count', () => {
    expect(celebrationFor([], 0, 7)).toBeNull();
  });

  it('only cheers for good shots', () => {
    expect(celebrationFor(['gutter'], 0, 0)?.intensity).toBe(0);
    expect(celebrationFor(['strike'], 1, 10)!.intensity).toBeGreaterThan(0);
  });
});
