import { describe, expect, it } from 'vitest';
import { LOUPE_GAP, LOUPE_SIZE, loupePlacement } from '../src/ui/Loupe';

const view = { width: 1000, height: 700 };
const S = LOUPE_SIZE;
const G = LOUPE_GAP;

/** Whether the loupe placed at `p` covers the finger at (x, y), with the gap around it. */
const covers = (p: { left: number; top: number }, x: number, y: number) =>
  x > p.left - G && x < p.left + S + G && y > p.top - G && y < p.top + S + G;

describe('where the loupe goes', () => {
  it('sits above and to the left of the finger, clear of it', () => {
    expect(loupePlacement(500, 400, view)).toEqual({ left: 500 - G - S, top: 400 - G - S });
  });

  it('goes to the right of the finger near the left edge', () => {
    expect(loupePlacement(60, 400, view)).toEqual({ left: 60 + G, top: 400 - G - S });
  });

  it('goes below the finger near the top edge', () => {
    expect(loupePlacement(500, 50, view)).toEqual({ left: 500 - G - S, top: 50 + G });
  });

  it('goes below and to the right in the top left corner', () => {
    expect(loupePlacement(10, 10, view)).toEqual({ left: 10 + G, top: 10 + G });
  });

  it('stays inside the view, and clear of the finger, in every corner and along every edge', () => {
    const places = [
      [0, 0],
      [view.width, 0],
      [0, view.height],
      [view.width, view.height],
      [view.width / 2, 0],
      [view.width / 2, view.height],
      [0, view.height / 2],
      [view.width, view.height / 2],
    ] as const;
    for (const [x, y] of places) {
      const p = loupePlacement(x, y, view);
      expect(p.left).toBeGreaterThanOrEqual(0);
      expect(p.top).toBeGreaterThanOrEqual(0);
      expect(p.left + S).toBeLessThanOrEqual(view.width);
      expect(p.top + S).toBeLessThanOrEqual(view.height);
      expect(covers(p, x, y), `finger at ${x},${y}`).toBe(false);
    }
  });

  it('keeps to the top left corner in a view smaller than the loupe', () => {
    expect(loupePlacement(50, 50, { width: 80, height: 80 })).toEqual({ left: 0, top: 0 });
  });
});
