import { describe, expect, it } from 'vitest';
import { triangulate, triangulateIndexed } from '../src/core/ops/triangulate';
import { pushPull } from '../src/core/ops/pushPull';
import type { Face } from '../src/core/Face';
import { P, World } from './helpers';

/** `triangulateIndexed`'s triangles, expanded back to three positions per triangle. */
function expanded(face: Face, offset = 0): { positions: number[]; corners: number; normals: number[] } {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const corners = triangulateIndexed(face, positions, normals, indices, offset);
  const out: number[] = [];
  for (const index of indices) out.push(...positions.slice((index - offset) * 3, (index - offset) * 3 + 3));
  return { positions: out, corners, normals };
}

function plain(face: Face): number[] {
  const positions: number[] = [];
  triangulate(face, positions, []);
  return positions;
}

const circle = (cx: number, r: number, n: number) =>
  Array.from({ length: n + 1 }, (_, i) =>
    P(cx + r * Math.cos((i / n) * Math.PI * 2), r * Math.sin((i / n) * Math.PI * 2)),
  );

describe('triangulateIndexed', () => {
  it('gives exactly the triangles of triangulate, each corner once, for convex, concave, holed and tilted faces', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0)); // square: a fan
    w.draw(...circle(3000, 500, 24)); // 24-sided cap: a fan
    w.draw(P(5000, 0), P(7000, 0), P(7000, 1000), P(6000, 1000), P(6000, 2000), P(5000, 2000), P(5000, 0)); // L: earcut
    w.draw(P(8000, 0), P(10000, 0), P(10000, 2000), P(8000, 2000), P(8000, 0));
    w.draw(P(8500, 500), P(9500, 500), P(9500, 1500), P(8500, 1500), P(8500, 500)); // a hole in the square above
    const box = w.faces.find((f) => f.outer.length === 4 && f.outer.every((v) => v.position.x <= 1000))!;
    w.history.run('Push', (e) => pushPull(e, e.faces.get(box.id)!, box.normal.z > 0 ? 1000 : -1000)); // walls: tilted faces
    expect(w.faces.some((f) => f.inner.length)).toBe(true);
    for (const face of w.faces) {
      const corners = face.outer.length + face.inner.reduce((sum, loop) => sum + loop.length, 0);
      const { positions, corners: count, normals } = expanded(face, 7);
      expect(count).toBe(corners);
      expect(normals).toHaveLength(corners * 3);
      expect(positions).toEqual(plain(face)); // bit for bit, in the same triangle order
    }
  });

  it('a quad has 4 corners and 6 indices, a 24-sided cap 24 corners and 66 indices', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.draw(...circle(3000, 500, 24));
    const count = (face: Face) => {
      const indices: number[] = [];
      return [triangulateIndexed(face, [], [], indices, 0), indices.length];
    };
    expect(w.faces.map(count).sort((a, b) => a[0]! - b[0]!)).toEqual([
      [4, 6],
      [24, 66],
    ]);
  });
});
