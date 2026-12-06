import { describe, expect, it } from 'vitest';
import { lensMap } from '../src/shared/lens';

/** The x and y shift at (x, y) px, from -1 to 1 (positive: samples from the right or below). */
const shift = (m: ReturnType<typeof lensMap>, x: number, y: number, step = 2) => {
  const o = (Math.floor(y / step) * m.width + Math.floor(x / step)) * 4;
  return [(m.data[o] - 128) / 127, (m.data[o + 1] - 128) / 127];
};

describe('lensMap', () => {
  const m = lensMap(200, 100, 20, 20);

  it('is one pixel per two, fully opaque', () => {
    expect([m.width, m.height]).toEqual([100, 50]);
    expect(m.data.filter((_, i) => i % 4 === 3).every((a) => a === 255)).toBe(true);
  });

  it('leaves the middle alone', () => {
    expect(shift(m, 100, 50)).toEqual([0, 0]);
  });

  it('pulls each edge inward, strongest at the edge', () => {
    const [left] = shift(m, 1, 50);
    const [right] = shift(m, 199, 50);
    const [, top] = shift(m, 100, 1);
    const [, bottom] = shift(m, 100, 99);
    expect(left).toBeGreaterThan(0.8);
    expect(right).toBeLessThan(-0.8);
    expect(top).toBeGreaterThan(0.8);
    expect(bottom).toBeLessThan(-0.8);
    expect(shift(m, 11, 50)[0]).toBeLessThan(left);
  });

  it('bends diagonally in a rounded corner', () => {
    const [x, y] = shift(m, 7, 7);
    expect(x).toBeGreaterThan(0);
    expect(y).toBeGreaterThan(0);
  });
});
