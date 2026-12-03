import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Entities } from '../src/core/Entities';
import { addEdge } from '../src/core/ops/addEdge';
import { addPolyline } from '../src/core/ops/addPolyline';
import { offset, offsetDistanceTo, orderChain, planOffset } from '../src/core/ops/offset';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);
const Z = P(0, 0, 1);

function draw(e: Entities, ...pts: Vector3[]): void {
  for (let i = 0; i + 1 < pts.length; i++) addEdge(e, pts[i]!, pts[i + 1]!);
}

function area(face: { outer: { position: Vector3 }[]; inner: { position: Vector3 }[][] }): number {
  const a = (loop: { position: Vector3 }[]) => {
    let s = 0;
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i]!.position;
      const q = loop[(i + 1) % loop.length]!.position;
      s += p.x * q.y - q.x * p.y;
    }
    return Math.abs(s / 2);
  };
  return a(face.outer) - face.inner.reduce((t, l) => t + a(l), 0);
}

function square4(e: Entities) {
  draw(e, P(0, 0), P(4000, 0), P(4000, 4000), P(0, 4000), P(0, 0));
  return [...e.faces.values()][0]!;
}

describe('offset', () => {
  it('offsets a 4 × 4 square inward by 1: a 2 × 2 island and a ring', () => {
    const e = new Entities();
    const face = square4(e);
    const r = offset(e, { kind: 'face', face }, -1000);
    expect(r.edges).toHaveLength(4);
    const faces = [...e.faces.values()].map((f) => ({ f, a: area(f) })).sort((x, y) => x.a - y.a);
    expect(faces).toHaveLength(2);
    expect(faces[0]!.a).toBeCloseTo(4e6, 0); // 2 × 2 m island
    expect(faces[1]!.a).toBeCloseTo(16e6 - 4e6, 0); // ring
    expect(faces[1]!.f.inner).toHaveLength(1); // the island is the ring's hole
  });

  it('offsets a face outward by 1: a ring around the original', () => {
    const e = new Entities();
    const face = square4(e);
    offset(e, { kind: 'face', face }, 1000);
    const areas = [...e.faces.values()].map(area).sort((a, b) => a - b);
    expect(areas[0]).toBeCloseTo(16e6, 0);
    expect(areas[1]).toBeCloseTo(36e6 - 16e6, 0);
  });

  it('keeps a circle a circle with a new radius', () => {
    const e = new Entities();
    const pts = Array.from({ length: 24 }, (_, i) =>
      P(2000 * Math.cos((i / 24) * Math.PI * 2), 2000 * Math.sin((i / 24) * Math.PI * 2)),
    );
    addPolyline(e, pts, { closed: true, curve: { kind: 'circle', center: P(0, 0), normal: Z, radius: 2000 } });
    const face = [...e.faces.values()][0]!;
    offset(e, { kind: 'face', face }, -500);
    expect(e.curves.size).toBe(2);
    const inner = [...e.curves.values()].find((c) => c.radius < 2000)!;
    expect(inner.radius).toBeCloseTo(2000 - 500 / Math.cos(Math.PI / 24), 3);
    expect([...e.edges.values()].filter((x) => x.curveId === inner.id)).toHaveLength(24);
    for (const v of e.vertices.values()) {
      const r = Math.hypot(v.position.x, v.position.y);
      expect(Math.abs(r - 2000) < 1e-3 || Math.abs(r - inner.radius) < 1e-3).toBe(true);
    }
  });

  it('offsets a concave L inward with mitred corners', () => {
    const e = new Entities();
    draw(e, P(0, 0), P(6000, 0), P(6000, 2000), P(2000, 2000), P(2000, 6000), P(0, 6000), P(0, 0));
    const face = [...e.faces.values()][0]!;
    const plan = planOffset(e, { kind: 'face', face }, -500)!;
    expect(plan.loops[0]!.points).toHaveLength(6);
    offset(e, { kind: 'face', face }, -500);
    const island = [...e.faces.values()].map(area).sort((a, b) => a - b)[0]!;
    // The L has arms 2 m wide: the inset one has arms 1 m wide.
    expect(island).toBeCloseTo(1000 * 5000 + 1000 * 4000 + 0, -3);
  });

  it('offsets an open chain to one side', () => {
    const e = new Entities();
    draw(e, P(0, 0), P(2000, 0), P(2000, 2000));
    const edges = [...e.edges.values()];
    const plan = planOffset(e, { kind: 'chain', edges, normal: Z }, 300)!;
    const pts = plan.loops[0]!.points;
    expect(plan.loops[0]!.closed).toBe(false);
    expect(pts).toHaveLength(3);
    // The path goes along +x then +y: its right-hand side is -y, then +x... mitred at the bend.
    const first = orderChain(edges)!.points[0]!;
    expect(first.x === 0 || first.y === 2000).toBe(true);
    const lengths = pts.slice(1).map((p, i) => p.distanceTo(pts[i]!));
    expect(lengths.every((l) => l > 1000)).toBe(true);
    const r = offset(e, { kind: 'chain', edges, normal: Z }, 300);
    expect(r.edges).toHaveLength(2);
    expect(e.edges.size).toBe(4);
  });

  it('clamps a distance that would collapse the loop', () => {
    const e = new Entities();
    const face = square4(e);
    const plan = planOffset(e, { kind: 'face', face }, -10_000)!;
    expect(Math.abs(plan.distance)).toBeLessThan(2000);
    expect(Math.abs(plan.distance)).toBeGreaterThan(1990);
    // Never inverted: every offset point stays inside the original square.
    for (const p of plan.loops[0]!.points) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(4000);
    }
  });

  it('reports the signed distance of a point: negative inside, positive outside', () => {
    const e = new Entities();
    const face = square4(e);
    const src = { kind: 'face', face } as const;
    expect(offsetDistanceTo(e, src, P(1000, 2000))).toBeCloseTo(-1000, 6);
    expect(offsetDistanceTo(e, src, P(5000, 2000))).toBeCloseTo(1000, 6);
  });

  it('does nothing for a zero distance', () => {
    const e = new Entities();
    const face = square4(e);
    expect(offset(e, { kind: 'face', face }, 0).edges).toHaveLength(0);
  });
});
