import { describe, expect, it } from 'vitest';
import { Governor, STEPS } from '../src/render/governor';

const run = (g: Governor, frameMs: number, seconds: number, active = true) => {
  const changes = [];
  for (let t = 0; t < seconds * 1000; t += frameMs) {
    const c = g.frame(frameMs, active);
    if (c) changes.push(c);
  }
  return changes;
};

describe('the graphics governor', () => {
  it('leaves a smooth game alone', () => {
    const g = new Governor('auto');
    expect(run(g, 16, 20)).toEqual([]);
    expect(g.current).toEqual(STEPS[0]);
  });
  it('steps down a slow game: resolution first, then Low, then resolution again, and stops at the bottom', () => {
    const g = new Governor('auto');
    const changes = run(g, 60, 60);
    expect(changes).toEqual(STEPS.slice(1));
    expect(g.current).toEqual(STEPS[STEPS.length - 1]);
  });
  it('keeps a chosen setting (only the resolution goes down)', () => {
    const high = new Governor('high');
    expect(run(high, 60, 60)).toEqual([{ quality: 'high', scale: 0.8 }]);
    const low = new Governor('low');
    expect(low.current.quality).toBe('low');
    expect(run(low, 60, 60).every((s) => s.quality === 'low')).toBe(true);
  });
  it("menus and pauses don't count", () => {
    const g = new Governor('auto');
    expect(run(g, 60, 30, false)).toEqual([]);
    expect(g.frame(5000, true)).toBeNull();
  });
});

describe('spotting a browser drawing without the graphics card', () => {
  it('knows the software renderers', async () => {
    const { isSoftwareRenderer } = await import('../src/render/governor');
    for (const name of [
      'Google SwiftShader',
      'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))',
      'llvmpipe (LLVM 15.0.7, 256 bits)',
      'Microsoft Basic Render Driver',
    ])
      expect(isSoftwareRenderer(name), name).toBe(true);
    for (const name of ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Apple M2', 'Adreno (TM) 740', null])
      expect(isSoftwareRenderer(name), String(name)).toBe(false);
  });
});
