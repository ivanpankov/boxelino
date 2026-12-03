import { describe, expect, it } from 'vitest';
import { RotateTool } from '../src/tools/RotateTool';
import { ICON_ROTATE, ROTATE_CURSOR } from '../src/tools/rotateCursor';
import { CTRL, P, World } from './helpers';

/** The Rotate pointer. How it looks in a browser is checked by eye. */
describe('Rotate pointer', () => {
  const parts = /^url\("data:image\/svg\+xml,([^"]+)"\) (\d+) (\d+), (\w+)$/.exec(ROTATE_CURSOR)!;
  const svg = decodeURIComponent(parts[1]!);

  const paths = (source: string) =>
    [...source.matchAll(/<path ([^>]*)\/>/g)].map((m) =>
      Object.fromEntries([...m[1]!.matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1]!, a[2]!])),
    );
  const [whiteShafts, whiteHeads, shafts, heads] = paths(svg);

  /** Degrees counterclockwise from 3 o'clock, as seen on the screen, from 0 to 360. */
  const angle = ([x, y]: number[]) => ((Math.atan2(16 - y!, x! - 16) * 180) / Math.PI + 360) % 360;
  const radius = ([x, y]: number[]) => Math.hypot(x! - 16, y! - 16);
  const arcs = [...shafts!.d!.matchAll(/M([\d. ]+)A([\d.]+) [\d.]+ 0 0 (\d) ([\d. ]+)/g)].map((m) => ({
    from: m[1]!.split(' ').map(Number),
    r: Number(m[2]),
    sweep: m[3],
    to: m[4]!.split(' ').map(Number),
  }));
  const triangles = heads!
    .d!.split('Z')
    .filter(Boolean)
    .map((path) =>
      path
        .slice(1)
        .split('L')
        .map((corner) => corner.split(' ').map(Number) as [number, number]),
    );

  it('is a 32 px SVG acting at its centre, with the system cross to fall back on', () => {
    expect(/<svg [^>]* width="32" height="32" viewBox="0 0 32 32"/.test(svg)).toBe(true);
    expect(parts.slice(2)).toEqual(['16', '16', 'crosshair']);
  });

  it('is two arrows, dark with a white edge', () => {
    expect([whiteShafts!.stroke, whiteHeads!.fill, shafts!.stroke, heads!.fill]).toEqual([
      '#fff',
      '#fff',
      '#111827',
      '#111827',
    ]);
    expect(whiteHeads!.d).toBe(heads!.d);
    expect(Number(shafts!['stroke-width'])).toBeLessThan(Number(whiteShafts!['stroke-width']));
    expect(arcs).toHaveLength(2);
    expect(triangles).toHaveLength(2);
  });

  it('chases clockwise: each head lies clockwise of its own shaft, the two half a turn apart', () => {
    arcs.forEach((arc, i) => {
      // A sweep flag of 1 runs clockwise on the screen.
      expect(arc.sweep).toBe('1');
      expect(radius(arc.from)).toBeCloseTo(arc.r, 1);
      const [first, second, tip] = triangles[i]!;
      // The flat side lies along one radius, and the tip is farther clockwise.
      expect(angle(second!)).toBeCloseTo(angle(first!), 1);
      expect((angle(first!) - angle(tip!) + 360) % 360).toBeGreaterThan(20);
      // The shaft ends under the head, between the flat side and the tip.
      expect(angle(arc.to)).toBeLessThan(angle(first!));
      expect(angle(arc.to)).toBeGreaterThan(angle(tip!));
    });
    expect((angle(triangles[1]![2]!) - angle(triangles[0]![2]!) + 360) % 360).toBeCloseTo(180, 1);
  });

  it('stays inside the 32 px square and leaves the middle 16 px across empty', () => {
    for (const arc of paths(svg).filter((p) => p.fill === 'none')) {
      const half = Number(arc['stroke-width']) / 2;
      expect(arcs[0]!.r - half).toBeGreaterThanOrEqual(8);
      expect(arcs[0]!.r + half).toBeLessThanOrEqual(16);
    }
    const half = Number(whiteHeads!['stroke-width']) / 2; // joined round, so no corner reaches farther
    for (const points of triangles) {
      points.forEach(([ax, ay], i) => {
        for (const v of [ax, ay]) {
          expect(v - half).toBeGreaterThanOrEqual(0);
          expect(v + half).toBeLessThanOrEqual(32);
        }
        // The nearest point of the side from this corner to the centre.
        const [bx, by] = points[(i + 1) % points.length]!;
        const [dx, dy] = [bx - ax, by - ay];
        const t = Math.max(0, Math.min(1, ((16 - ax) * dx + (16 - ay) * dy) / (dx * dx + dy * dy)));
        expect(radius([ax + t * dx, ay + t * dy]) - half).toBeGreaterThanOrEqual(8);
      });
    }
  });

  it('draws the icon from the same shapes, in the text colour', () => {
    expect(paths(ICON_ROTATE).map((p) => p.d)).toEqual([shafts!.d, heads!.d]);
    expect(ICON_ROTATE).not.toContain('#');
  });

  it('is the Rotate tool pointer and icon, and stays through a rotation', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0));
    w.selection.set(
      w.edges.map((e) => e.id),
      [],
    );
    const tool = new RotateTool();
    w.use(tool);
    expect(tool.icon).toBe(ICON_ROTATE);
    expect(tool.cursor).toBe(ROTATE_CURSOR);
    w.click(P(0, 0)); // the centre
    w.click(P(1000, 0)); // the reference direction
    w.hoverAt(P(0, -1000), CTRL); // clockwise, copying
    expect(tool.vcbValue()).toBe('-90.0°');
    expect(tool.cursor).toBe(ROTATE_CURSOR);
  });
});
