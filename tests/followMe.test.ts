import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Edge } from '../src/core/Edge';
import { Entities } from '../src/core/Entities';
import type { Face } from '../src/core/Face';
import { addEdge } from '../src/core/ops/addEdge';
import { addPolyline } from '../src/core/ops/addPolyline';
import { followMe } from '../src/core/ops/followMe';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);

function draw(e: Entities, ...pts: Vector3[]): void {
  for (let i = 0; i + 1 < pts.length; i++) addEdge(e, pts[i]!, pts[i + 1]!);
}

function solid(e: Entities): boolean {
  // The path itself stays behind as loose edges inside the solid.
  return [...e.edges.values()].filter((edge) => edge.faces.size > 0).every((edge) => edge.faces.size === 2);
}

/** Signed volume (divergence theorem); positive when the faces point outward. */
function volume(e: Entities): number {
  let v = 0;
  for (const f of e.faces.values()) {
    const pts = f.outer.map((x) => x.position);
    for (let i = 1; i + 1 < pts.length; i++) {
      v += pts[0]!.dot(new Vector3().crossVectors(pts[i]!, pts[i + 1]!)) / 6;
    }
  }
  return v;
}

describe('followMe', () => {
  it('sweeps a circle along an L path into a closed solid', () => {
    const e = new Entities();
    // Path: along +x, then up +z. Circle profile in the plane x = 0 at the path start.
    draw(e, P(0, 0), P(2000, 0), P(2000, 0, 2000));
    const pathEdges = [...e.edges.values()];
    const ring = Array.from({ length: 12 }, (_, i) =>
      P(0, 100 * Math.cos((i / 12) * Math.PI * 2), 100 * Math.sin((i / 12) * Math.PI * 2)),
    );
    addPolyline(e, ring, { closed: true, curve: { kind: 'circle', center: P(0, 0), normal: P(1, 0), radius: 100 } });
    const profile = [...e.faces.values()][0]!;
    expect(profile.normal.x).not.toBe(0);

    const result = followMe(e, profile, pathEdges);
    expect(result).not.toBeNull();
    expect(solid(e)).toBe(true);
    expect(e.faces.has(profile.id)).toBe(false);
    // 12 quads per segment, two segments, two caps.
    expect(result!.faces).toHaveLength(12 * 2 + 2);
    expect(Math.abs(volume(e))).toBeGreaterThan(Math.PI * 100 * 100 * 3000);
    expect(volume(e)).toBeGreaterThan(0); // faces point outward
  });

  it('soft-flags the lengthwise edges of a smooth profile', () => {
    const e = new Entities();
    draw(e, P(0, 0), P(2000, 0));
    const path = [...e.edges.values()];
    const ring = Array.from({ length: 8 }, (_, i) =>
      P(0, 50 * Math.cos((i / 8) * Math.PI * 2), 50 * Math.sin((i / 8) * Math.PI * 2)),
    );
    addPolyline(e, ring, { closed: true, curve: { kind: 'circle', center: P(0, 0), normal: P(1, 0), radius: 50 } });
    followMe(e, [...e.faces.values()][0]!, path);
    const lengthwise = [...e.edges.values()].filter(
      (x) => x.faces.size > 0 && Math.abs(x.start.position.x - x.end.position.x) > 1000,
    );
    expect(lengthwise).toHaveLength(8);
    expect(lengthwise.every((x) => x.soft)).toBe(true);
    expect(solid(e)).toBe(true);
  });

  it('makes a moulding frame: a rectangle profile around a rectangular path', () => {
    const e = new Entities();
    // Square path on the ground; profile at the corner (0,0), perpendicular to the first segment (+x).
    draw(e, P(0, 0), P(3000, 0), P(3000, 3000), P(0, 3000), P(0, 0));
    const path = [...e.edges.values()].filter((x) => x.start.position.z === 0);
    const [f] = [...e.faces.values()];
    if (f) e.removeFace(f); // the floor is not part of the path
    addPolyline(e, [P(0, 0, 0), P(0, 100, 0), P(0, 100, 100), P(0, 0, 100)], { closed: true });
    const profile = [...e.faces.values()].find((x) => Math.abs(x.normal.x) > 0.9)!;
    const result = followMe(e, profile, path);
    expect(result).not.toBeNull();
    expect(e.faces.has(profile.id)).toBe(false);
    // Four sides of four faces each, and no caps: a closed ring.
    expect(result!.faces).toHaveLength(16);
    expect(solid(e)).toBe(true);
    expect(volume(e)).toBeCloseTo((3000 ** 2 - 2800 ** 2) * 100, -3); // a ring 100 wide inside the path
  });

  it('lathes a half profile around a circle path into a closed solid', () => {
    const e = new Entities();
    const R = 1000;
    const N = 24;
    const circle = Array.from({ length: N }, (_, i) =>
      P(R * Math.cos((i / N) * Math.PI * 2), R * Math.sin((i / N) * Math.PI * 2)),
    );
    const { edges } = addPolyline(e, circle, {
      closed: true,
      curve: { kind: 'circle', center: P(0, 0), normal: P(0, 0, 1), radius: R },
    });
    for (const f of [...e.faces.values()]) e.removeFace(f);
    // Profile in the plane y = 0 (containing the z axis), a rectangle from the path vertex at (R, 0, 0).
    addPolyline(e, [P(R, 0, 0), P(R - 200, 0, 0), P(R - 200, 0, 300), P(R, 0, 300)], { closed: true });
    const profile = [...e.faces.values()].find((x) => Math.abs(x.normal.y) > 0.9)!;
    const result = followMe(e, profile, edges);
    expect(result).not.toBeNull();
    expect(solid(e)).toBe(true);
    expect(result!.faces).toHaveLength(N * 4);
    expect(volume(e)).toBeGreaterThan(0);
  });

  /**
   * A square path with a 100 mm square profile at the corner (0,0), facing +x. The profile is
   * raised off the ground so that drawing it does not split a side of the path. The corner
   * (0,3000) is in the profile's plane too, and its other side is also square to the profile.
   */
  function frame(): { e: Entities; path: Edge[]; profile: Face } {
    const e = new Entities();
    draw(e, P(0, 0), P(3000, 0), P(3000, 3000), P(0, 3000), P(0, 0));
    for (const f of [...e.faces.values()]) e.removeFace(f);
    const path = [...e.edges.values()];
    addPolyline(e, [P(0, 0, 50), P(0, 100, 50), P(0, 100, 150), P(0, 0, 150)], { closed: true });
    return { e, path, profile: [...e.faces.values()][0]! };
  }

  const loose = (e: Entities) => [...e.edges.values()].filter((edge) => edge.faces.size === 0);

  it('starts a closed path at the corner by the profile, whatever order the edges come in', () => {
    for (let shift = 0; shift < 4; shift++) {
      for (const reversed of [false, true]) {
        const { e, path, profile } = frame();
        const order = [...path.slice(shift), ...path.slice(0, shift)];
        if (reversed) order.reverse();
        expect(followMe(e, profile, order)).not.toBeNull();
        expect(solid(e)).toBe(true);
        expect(volume(e)).toBeCloseTo((3000 ** 2 - 2800 ** 2) * 100, -3);
      }
    }
  });

  it('starts an open path at the end by the profile when both ends are in its plane', () => {
    for (const reversed of [false, true]) {
      const e = new Entities();
      draw(e, P(0, 0), P(2000, 0), P(2000, 1000), P(0, 1000));
      const path = [...e.edges.values()];
      if (reversed) path.reverse();
      addPolyline(e, [P(0, -50, 50), P(0, 50, 50), P(0, 50, 150), P(0, -50, 150)], { closed: true });
      const result = followMe(e, [...e.faces.values()][0]!, path)!;
      // Started from the far end, the sweep would run 1000 inside the path and stop short of it.
      const xs = result.faces.flatMap((f) => f.outer.map((v) => v.position.x));
      expect(Math.max(...xs)).toBeCloseTo(2050);
      expect(solid(e)).toBe(true);
    }
  });

  it('removes the profile outline that the sweep moved away from', () => {
    const { e, path, profile } = frame();
    followMe(e, profile, path);
    // The first section moved onto the mitre plane: only the path is left loose.
    expect(loose(e)).toHaveLength(path.length);
    expect(loose(e).every((edge) => path.includes(edge))).toBe(true);
    expect([...e.vertices.values()].every((v) => v.edges.size > 0)).toBe(true);
  });

  it('removes the outline of a tilted profile on an open path', () => {
    const e = new Entities();
    draw(e, P(0, 0), P(2000, 0));
    const path = [...e.edges.values()];
    // In the plane x = z / 10 through the path's start: leaning, but well within the limit.
    addPolyline(e, [P(5, -50, 50), P(5, 50, 50), P(15, 50, 150), P(15, -50, 150)], { closed: true });
    expect(followMe(e, [...e.faces.values()][0]!, path)).not.toBeNull();
    expect(loose(e)).toEqual(path);
    expect(solid(e)).toBe(true);
    expect([...e.vertices.values()].every((v) => v.edges.size > 0)).toBe(true);
  });

  it('keeps an old profile edge that another face uses', () => {
    const { e, path, profile } = frame();
    // A flap hanging from the profile's top edge, which the sweep leaves behind.
    addPolyline(e, [P(0, 0, 150), P(-200, 0, 150), P(-200, 100, 150), P(0, 100, 150)], { closed: false });
    const flap = [...e.faces.values()].find((f) => f !== profile)!;
    followMe(e, profile, path);
    expect(e.faces.has(flap.id)).toBe(true);
    for (let i = 0; i < flap.outer.length; i++) {
      expect(e.edgeBetween(flap.outer[i]!, flap.outer[(i + 1) % flap.outer.length]!)).toBeDefined();
    }
  });

  it('sweeps cleanly when drawing the profile split a side of the path', () => {
    for (let shift = 0; shift < 5; shift++) {
      const e = new Entities();
      draw(e, P(0, 0), P(3000, 0), P(3000, 3000), P(0, 3000), P(0, 0));
      for (const f of [...e.faces.values()]) e.removeFace(f);
      // Standing on the ground, so its bottom edge lies along a side and splits it 100 from the corner.
      addPolyline(e, [P(0, 0, 0), P(0, 100, 0), P(0, 100, 100), P(0, 0, 100)], { closed: true });
      const profile = [...e.faces.values()].find((f) => Math.abs(f.normal.x) > 0.9)!;
      const along = (edge: Edge) => edge.start.position.z === 0 && edge.end.position.z === 0;
      const path = [...e.edges.values()].filter(along);
      expect(path).toHaveLength(5);

      const result = followMe(e, profile, [...path.slice(shift), ...path.slice(0, shift)])!;
      expect(result.faces).toHaveLength(16);
      expect(solid(e)).toBe(true);
      expect(volume(e)).toBeCloseTo((3000 ** 2 - 2800 ** 2) * 100, -3);
      // The bottom edge of the old profile is part of the path, so it stays.
      expect(path.every((edge) => e.edges.get(edge.id) === edge)).toBe(true);
    }
  });

  it('can start partway along a straight side', () => {
    const e = new Entities();
    draw(e, P(1500, 0), P(3000, 0), P(3000, 3000), P(0, 3000), P(0, 0), P(1500, 0));
    for (const f of [...e.faces.values()]) e.removeFace(f);
    const path = [...e.edges.values()];
    addPolyline(e, [P(1500, 0, 50), P(1500, 100, 50), P(1500, 100, 150), P(1500, 0, 150)], { closed: true });
    const result = followMe(e, [...e.faces.values()][0]!, path)!;
    // Five segments: the side holding the profile is swept in two halves.
    expect(result.faces).toHaveLength(5 * 4);
    expect(solid(e)).toBe(true);
    expect(volume(e)).toBeCloseTo((3000 ** 2 - 2800 ** 2) * 100, -3);
  });

  it('keeps a curved path smooth where one of its segments is split', () => {
    const e = new Entities();
    const bend = [P(0, 0), P(1000, 0), P(1866, 500), P(2366, 1366)];
    const { edges } = addPolyline(e, bend, {
      closed: false,
      curve: { kind: 'arc', center: P(1000, 1732), normal: P(0, 0, 1), radius: 1732 },
    });
    // A line touching the middle of the second segment splits it in two.
    addEdge(e, P(1433, 250), P(1433, -500));
    const path = [...e.edges.values()].filter((edge) => edge.curveId === edges[0]!.curveId);
    expect(path).toHaveLength(4);
    addPolyline(e, [P(0, -50, -50), P(0, 50, -50), P(0, 50, 50), P(0, -50, 50)], { closed: true });
    const result = followMe(e, [...e.faces.values()][0]!, path)!;
    expect(result.faces).toHaveLength(3 * 4 + 2);
    // The rings at the two corners of the arc are soft, and those at the ends are not.
    const rings = [...e.edges.values()].filter(
      (edge) => edge.faces.size === 2 && Math.abs(edge.start.position.distanceTo(edge.end.position) - 100) < 20,
    );
    expect(rings.filter((edge) => edge.soft)).toHaveLength(2 * 4);
  });

  it('rejects a profile that is not perpendicular to the path', () => {
    const e = new Entities();
    draw(e, P(0, 0), P(2000, 0));
    const path = [...e.edges.values()];
    addPolyline(e, [P(0, 0, 0), P(300, 0, 0).setY(100).setX(0), P(0, 100, 100), P(0, 0, 100)], { closed: true });
    // A profile lying along the path (in the plane y = 0) instead.
    const e2 = new Entities();
    draw(e2, P(0, 0), P(2000, 0));
    const path2 = [...e2.edges.values()];
    addPolyline(e2, [P(0, 0, 0), P(0, 0, 200), P(300, 0, 200), P(300, 0, 0)], { closed: true });
    const flat = [...e2.faces.values()][0]!;
    const before = e2.faces.size;
    expect(followMe(e2, flat, path2)).toBeNull();
    expect(e2.faces.size).toBe(before);
    expect(path.length).toBe(1);
  });
});
