import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  arcOffsets,
  distanceToLine,
  lineMeetsLine,
  lineMeetsPlane,
  mitrePlane,
  rail,
  wedgeAngle,
  wedgeKind,
  wedgeOf,
} from '../src/core/ops/filletMath';

const V = (x: number, y: number, z = 0) => new Vector3(x, y, z);
const deg = (d: number) => (d * Math.PI) / 180;

/** Unit directions of two faces meeting at wedge angle `theta` about the x axis (edge along x). */
function wedge(theta: number): [Vector3, Vector3] {
  return [V(0, 1, 0), V(0, Math.cos(theta), Math.sin(theta))];
}

describe('filletMath: the wedge', () => {
  it('has a tangent distance of r at 90° and ball offset r·√2', () => {
    const [a, b] = wedge(deg(90));
    const w = wedgeOf(a, b, 100)!;
    expect(w.tangent).toBeCloseTo(100, 9);
    expect(w.centre).toBeCloseTo(100 * Math.SQRT2, 9);
    expect(w.bisector.dot(a)).toBeCloseTo(Math.SQRT1_2, 9);
  });

  it('matches the closed forms at 120° and 60°', () => {
    for (const d of [120, 60]) {
      const [a, b] = wedge(deg(d));
      const w = wedgeOf(a, b, 50)!;
      expect(w.theta).toBeCloseTo(deg(d), 9);
      expect(w.tangent).toBeCloseTo(50 / Math.tan(deg(d / 2)), 9);
      expect(w.centre).toBeCloseTo(50 / Math.sin(deg(d / 2)), 9);
    }
  });

  it('reports a flat and a closed wedge as degenerate', () => {
    expect(wedgeKind(deg(180))).toBe('flat');
    expect(wedgeKind(deg(0))).toBe('sharp');
    expect(wedgeKind(deg(90))).toBe('ok');
    const [a, b] = wedge(deg(180));
    expect(wedgeOf(a, b, 10)).toBeNull();
    expect(wedgeAngle(a, a)).toBeCloseTo(0, 9);
    expect(wedgeOf(a, a, 10)).toBeNull();
  });
});

describe('filletMath: the arc', () => {
  it('starts and ends on the faces and every point is one radius from the ball centre', () => {
    for (const d of [60, 90, 120, 150]) {
      const [a, b] = wedge(deg(d));
      const w = wedgeOf(a, b, 30)!;
      const arc = arcOffsets(a, b, 30, 6);
      expect(arc).toHaveLength(7);
      expect(arc[0]!.distanceTo(a.clone().multiplyScalar(w.tangent))).toBeLessThan(1e-9);
      expect(arc[6]!.distanceTo(b.clone().multiplyScalar(w.tangent))).toBeLessThan(1e-9);
      const centre = w.bisector.clone().multiplyScalar(w.centre);
      for (const p of arc) expect(p.distanceTo(centre)).toBeCloseTo(30, 9);
      // Tangent: the radius to each end is perpendicular to its face.
      expect(arc[0]!.clone().sub(centre).dot(a)).toBeCloseTo(0, 9);
      expect(arc[6]!.clone().sub(centre).dot(b)).toBeCloseTo(0, 9);
    }
  });

  it('spaces the points evenly in angle', () => {
    const [a, b] = wedge(deg(90));
    const arc = arcOffsets(a, b, 10, 4);
    const centre = wedgeOf(a, b, 10)!.bisector.multiplyScalar(10 * Math.SQRT2);
    const angles = arc.slice(1).map((p, i) => p.clone().sub(centre).angleTo(arc[i]!.clone().sub(centre)));
    for (const x of angles) expect(x).toBeCloseTo(angles[0]!, 9);
  });

  it('is one flat chord at one segment', () => {
    const [a, b] = wedge(deg(90));
    const arc = arcOffsets(a, b, 10, 1);
    expect(arc).toHaveLength(2);
    expect(arc[0]!.distanceTo(arc[1]!)).toBeCloseTo(10 * Math.SQRT2, 9);
  });
});

describe('filletMath: rails and planes', () => {
  it('meets a plane, and reports a rail along it', () => {
    const r = rail(V(0, 0, 0), V(1, 0, 0), V(0, 5, 5));
    expect(lineMeetsPlane(r, V(1, 0, 0), 7)!.toArray()).toEqual([7, 5, 5]);
    expect(lineMeetsPlane(r, V(0, 0, 1), 7)).toBeNull();
  });

  it('measures the distance from a point to a line', () => {
    expect(distanceToLine(V(3, 4, 0), { point: V(0, 0, 0), dir: V(1, 0, 0) })).toBeCloseTo(4, 9);
  });

  it('meets two lines that cross, and not skew ones', () => {
    const x = lineMeetsLine({ point: V(0, 0, 0), dir: V(1, 0, 0) }, { point: V(5, -3, 0), dir: V(0, 1, 0) }, 1e-6);
    expect(x!.toArray()).toEqual([5, 0, 0]);
    expect(
      lineMeetsLine({ point: V(0, 0, 0), dir: V(1, 0, 0) }, { point: V(5, -3, 2), dir: V(0, 1, 0) }, 1e-6),
    ).toBeNull();
    expect(
      lineMeetsLine({ point: V(0, 0, 0), dir: V(1, 0, 0) }, { point: V(0, 1, 0), dir: V(1, 0, 0) }, 1e-6),
    ).toBeNull();
  });

  it('puts the mitre plane through the intersection of two equal cylinders', () => {
    // Two edges of a box top corner at the origin: along +x and +y, solid below z = 0, radius 10.
    const r = 10;
    const axis1 = rail(V(0, 0, 0), V(1, 0, 0), V(0, r, -r)); // cylinder 1: along x
    const axis2 = rail(V(0, 0, 0), V(0, 1, 0), V(r, 0, -r)); // cylinder 2: along y
    const x = lineMeetsLine(axis1, axis2, 1e-9)!;
    const plane = mitrePlane(x, V(1, 0, 0), V(0, 1, 0))!;
    expect(plane.n.x).toBeCloseTo(Math.SQRT1_2, 9);
    expect(plane.n.y).toBeCloseTo(-Math.SQRT1_2, 9);
    // Every point of cylinder 1 that lies on the mitre plane is also on cylinder 2.
    for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 12) {
      const y = r + r * Math.cos(angle);
      const z = -r + r * Math.sin(angle);
      // n · p = d with p = (s, y, z): solve for s.
      const s = (plane.d - plane.n.y * y - plane.n.z * z) / plane.n.x;
      expect(distanceToLine(V(s, y, z), axis2)).toBeCloseTo(r, 6);
    }
  });

  it('has no mitre plane for equal directions', () => {
    expect(mitrePlane(V(0, 0, 0), V(1, 0, 0), V(1, 0, 0))).toBeNull();
  });
});
