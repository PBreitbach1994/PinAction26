import { describe, expect, it } from 'vitest';
import { approachFor, bestSole, footwork, getShoe, HOUSE_SHOES, idealSlide, parseFootwear, SHOES } from '../src/shoes';

const setup = (shoeId: string, soleId: string, heelId?: string) => parseFootwear({ shoeId, soleId, heelId });

describe('shoes and approaches', () => {
  it('every shoe has its soles and heels, ids unique per shoe, included parts first', () => {
    for (const s of SHOES) {
      expect(s.soles.length).toBeGreaterThanOrEqual(s.included.soles);
      expect(new Set(s.soles.map((x) => x.id)).size).toBe(s.soles.length);
      if (!s.interchangeable) expect(s.soles).toHaveLength(1);
    }
    expect(getShoe('dexter-sst-8-pro').soles[0].name).toBe('SST S8');
  });

  it("a center's approaches vary by day around its usual grip, deterministically", () => {
    const a = approachFor('starlite-72', 'game-1');
    expect(approachFor('starlite-72', 'game-1')).toEqual(a);
    const grips = Array.from({ length: 40 }, (_, i) => approachFor('starlite-72', `g${i}`).grip);
    expect(Math.min(...grips)).toBeGreaterThanOrEqual(5.5);
    expect(Math.max(...grips)).toBeLessThanOrEqual(8.5);
    expect(new Set(grips).size).toBeGreaterThan(10);
  });

  it('the right sole slides smoothly; too grippy sticks (late, pulled); too slick slides long (early); both cost accuracy', () => {
    const approach = { grip: 7, label: 'sticky' };
    const ideal = Math.round(idealSlide(7));
    const right = footwork(setup('dexter-the-9', `the9-s${ideal}`, 'dex-h5'), approach);
    expect(right).toMatchObject({ feel: 'smooth', accuracy: 1, timingBias: 0 });
    const grippy = footwork(setup('dexter-the-9', 'the9-s2', 'dex-h5'), approach);
    expect(grippy.feel).toBe('sticking');
    expect(grippy.timingBias).toBeLessThan(0);
    expect(grippy.accuracy).toBeLessThan(0.75);
    const slick = footwork(setup('dexter-the-9', 'the9-s10', 'dex-h8'), { grip: 1, label: 'very slick' });
    expect(slick.feel).toBe('sliding too far');
    expect(slick.timingBias).toBeGreaterThan(0);
  });

  it('a braking heel shortens the slide', () => {
    const approach = { grip: 5, label: 'medium' };
    expect(footwork(setup('dexter-the-9', 'the9-s6', 'dex-h1'), approach).mismatch).toBeLessThan(
      footwork(setup('dexter-the-9', 'the9-s6', 'dex-h8'), approach).mismatch,
    );
  });

  it('rental shoes suit a medium approach, not a sticky or slick one; the best sole is picked from those you own', () => {
    expect(footwork(HOUSE_SHOES, { grip: 5, label: 'medium' }).feel).toBe('smooth');
    expect(footwork(HOUSE_SHOES, { grip: 9.5, label: 'very sticky' }).accuracy).toBeLessThan(1);
    const shoe = getShoe('3g-tour-ultra');
    expect(
      bestSole(
        shoe,
        shoe.soles.map((s) => s.id),
        { grip: 1, label: 'very slick' },
      ).name,
    ).toBe('Cleated');
    expect(
      bestSole(
        shoe,
        shoe.soles.map((s) => s.id),
        { grip: 9, label: 'very sticky' },
      ).name,
    ).toBe('Chrome');
  });

  it('anything unknown falls back to what the shoe has', () => {
    expect(parseFootwear(null)).toEqual(HOUSE_SHOES);
    expect(parseFootwear({ shoeId: 'dexter-sst-8-pro', soleId: 'nope' })).toEqual({
      shoeId: 'dexter-sst-8-pro',
      soleId: 'sst-s8',
      heelId: 'dex-h5',
    });
  });
});
