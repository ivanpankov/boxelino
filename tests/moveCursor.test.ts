import { describe, expect, it } from 'vitest';
import { MoveTool } from '../src/tools/MoveTool';
import { MOVE_CURSOR } from '../src/tools/moveCursor';

/** The Move pointer. How it looks in a browser is checked by eye. */
describe('Move pointer', () => {
  const parts = /^url\("data:image\/svg\+xml,([^"]+)"\) (\d+) (\d+), (\w+)$/.exec(MOVE_CURSOR)!;
  const svg = decodeURIComponent(parts[1]!);
  const attribute = (name: string) => new RegExp(` ${name}="([^"]*)"`).exec(svg)![1]!;
  const arrows = attribute('d')
    .split('Z')
    .filter(Boolean)
    .map((path) =>
      path
        .slice(1)
        .split('L')
        .map((corner) => corner.split(' ').map(Number) as [number, number]),
    );
  const halfOutline = Number(attribute('stroke-width')) / 2;

  it('is a 32 px SVG acting at its centre, with the system move pointer to fall back on', () => {
    expect([attribute('width'), attribute('height')]).toEqual(['32', '32']);
    expect(parts.slice(2)).toEqual(['16', '16', 'move']);
  });

  it('is the Move tool pointer', () => {
    expect(new MoveTool().cursor).toBe(MOVE_CURSOR);
  });

  it('is white with a dark outline', () => {
    expect(attribute('fill')).toBe('#fff');
    expect(attribute('stroke')).toBe('#111827');
  });

  it('draws four arrows, one to each side, inside the 32 px square', () => {
    expect(arrows).toHaveLength(4);
    for (const [x, y] of arrows.flat()) {
      for (const v of [x, y]) {
        expect(v - halfOutline).toBeGreaterThanOrEqual(0);
        expect(v + halfOutline).toBeLessThanOrEqual(32);
      }
    }
    // Each arrow's tip is its corner farthest from the centre.
    const far = ([x, y]: [number, number]) => Math.hypot(x - 16, y - 16);
    const tips = arrows.map((corners) => corners.reduce((a, b) => (far(b) > far(a) ? b : a)));
    expect(tips).toEqual([
      [16, 1],
      [31, 16],
      [16, 31],
      [1, 16],
    ]);
  });

  it('leaves the middle 16 px across empty, so a centred snap marker shows', () => {
    for (const corners of arrows) {
      corners.forEach(([ax, ay], i) => {
        const [bx, by] = corners[(i + 1) % corners.length]!;
        // The nearest point of this side to the centre.
        const [dx, dy] = [bx - ax, by - ay];
        const t = Math.max(0, Math.min(1, ((16 - ax) * dx + (16 - ay) * dy) / (dx * dx + dy * dy)));
        expect(Math.hypot(ax + t * dx - 16, ay + t * dy - 16) - halfOutline).toBeGreaterThanOrEqual(8);
      });
    }
  });
});
