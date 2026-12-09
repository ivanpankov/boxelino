import { describe, expect, it } from 'vitest';
import { cellular, createRandom, fbm, hash2, valueNoise } from '../src/textures/noise';

describe('texture noise', () => {
  it('gives the same numbers for the same seed, and others for another seed', () => {
    const a = createRandom(7);
    const b = createRandom(7);
    const c = createRandom(8);
    const first = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(first);
    expect([c(), c(), c()]).not.toEqual(first);
    expect(hash2(3, 4, 5)).toBe(hash2(3, 4, 5));
    expect(hash2(3, 4, 5)).not.toBe(hash2(4, 3, 5));
    expect(valueNoise(0.37, 0.61, 5, 7, 2)).toBe(valueNoise(0.37, 0.61, 5, 7, 2));
    expect(fbm(0.37, 0.61, 5, 7, 3, 2)).toBe(fbm(0.37, 0.61, 5, 7, 3, 2));
    expect(valueNoise(0.37, 0.61, 5, 7, 2)).not.toBe(valueNoise(0.37, 0.61, 5, 7, 3));
  });

  it('keeps its values in range', () => {
    const random = createRandom(1);
    for (let i = 0; i < 2000; i++) {
      const u = random() * 3 - 1;
      const v = random() * 3 - 1;
      expect(hash2(Math.floor(u * 50), Math.floor(v * 50), 9)).toBeGreaterThanOrEqual(0);
      expect(hash2(Math.floor(u * 50), Math.floor(v * 50), 9)).toBeLessThan(1);
      const n = valueNoise(u, v, 6, 9, 4);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(1);
      const f = fbm(u, v, 3, 4, 4, 4);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThanOrEqual(1);
      const c = cellular(u, v, 8, 8, 3);
      expect(c.d1).toBeGreaterThanOrEqual(0);
      expect(c.d2).toBeGreaterThanOrEqual(c.d1);
      expect(c.id).toBeGreaterThanOrEqual(0);
      expect(c.id).toBeLessThan(1);
    }
  });

  it('repeats exactly at its period, in both directions', () => {
    const random = createRandom(2);
    for (let i = 0; i < 300; i++) {
      const u = random();
      const v = random();
      expect(valueNoise(u + 1, v, 6, 9, 4)).toBeCloseTo(valueNoise(u, v, 6, 9, 4), 9);
      expect(valueNoise(u, v - 1, 6, 9, 4)).toBeCloseTo(valueNoise(u, v, 6, 9, 4), 9);
      expect(fbm(u + 2, v + 1, 3, 4, 4, 4)).toBeCloseTo(fbm(u, v, 3, 4, 4, 4), 9);
      const a = cellular(u, v, 7, 5, 3);
      const b = cellular(u - 1, v + 1, 7, 5, 3);
      expect(b.d1).toBeCloseTo(a.d1, 9);
      expect(b.d2).toBeCloseTo(a.d2, 9);
      expect(b.id).toBe(a.id);
    }
  });
});
