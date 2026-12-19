import { describe, expect, it } from 'vitest';
import { DEFAULT_LOOK, parseLook } from '../src/look';

describe('bowler looks', () => {
  it('keeps valid choices', () => {
    const look = { ...DEFAULT_LOOK, jersey: '#123ABC', pattern: 'stripes', number: 7, backName: "o'neil" };
    expect(parseLook(look)).toEqual({ ...DEFAULT_LOOK, jersey: '#123abc', pattern: 'stripes', number: 7, backName: "O'NEIL" });
  });
  it('falls back to the defaults for anything bad', () => {
    expect(parseLook(null)).toEqual(DEFAULT_LOOK);
    expect(parseLook({ jersey: 'red', pattern: 'plaid', number: 100, backName: '<script>', skin: '#12345' })).toEqual({
      ...DEFAULT_LOOK,
      backName: 'SCRIPT',
    });
    expect(parseLook({ number: 3.5 }).number).toBeNull();
    expect(parseLook({ backName: 'A VERY LONG NAME INDEED' }).backName).toHaveLength(12);
  });
});
