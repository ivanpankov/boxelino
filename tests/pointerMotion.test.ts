import { describe, expect, it } from 'vitest';
import { FPS, easeInOut, glidePath, glideSeconds } from '../scripts/pointer-motion';

const length = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(b.x - a.x, b.y - a.y);

describe('easing', () => {
  it('runs from 0 to 1, slow at both ends and fastest in the middle', () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(0.5)).toBe(0.5);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(0.1)).toBeLessThan(0.1);
    expect(easeInOut(0.9)).toBeGreaterThan(0.9);
    for (const t of [0.1, 0.25, 0.4]) expect(easeInOut(t)).toBeCloseTo(1 - easeInOut(1 - t), 12);
  });

  it('shows in the steps of a glide: small, then large, then small, and never backwards', () => {
    const path = glidePath({ x: 0, y: 0 }, { x: 600, y: 0 });
    const steps = path.slice(1).map((at, i) => at.x - path[i]!.x);
    const middle = steps[Math.floor(steps.length / 2)]!;
    expect(Math.min(...steps)).toBeGreaterThan(0);
    expect(steps[0]!).toBeLessThan(middle / 5);
    expect(steps.at(-1)!).toBeLessThan(middle / 5);
  });
});

describe('duration by distance', () => {
  it('takes longer for farther, between 0.4 and 0.9 seconds', () => {
    expect(glideSeconds(1)).toBeCloseTo(0.4, 2);
    expect(glideSeconds(500)).toBeGreaterThan(glideSeconds(100));
    expect(glideSeconds(1000)).toBeCloseTo(0.9, 12);
    expect(glideSeconds(5000)).toBeCloseTo(0.9, 12);
  });

  it('gives one place for each frame of that time, after the start', () => {
    for (const x of [20, 500, 2000]) {
      const path = glidePath({ x: 0, y: 0 }, { x, y: 0 });
      expect(path.length - 1).toBe(Math.round(glideSeconds(x) * FPS));
    }
  });
});

describe('the path', () => {
  it('starts and ends on the given places, along the straight line between them', () => {
    const from = { x: 12.5, y: 700 };
    const to = { x: 903.25, y: 81.75 };
    const path = glidePath(from, to);
    expect(path[0]).toEqual(from);
    expect(path.at(-1)).toEqual(to);
    for (const at of path) expect(length(from, at) + length(at, to)).toBeCloseTo(length(from, to), 6);
  });

  it('does not linger when the pointer is already there', () => {
    const here = { x: 40, y: 50 };
    expect(glidePath(here, here)).toEqual([here, here]);
  });
});
