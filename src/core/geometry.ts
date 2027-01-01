import { Vector3 } from 'three';
import { PARALLEL_EPS, PLANE_EPS, POINT_EPS } from './tolerance';
import type { Edge } from './Edge';
import type { Face } from './Face';
import type { Vertex } from './Vertex';

export interface Vec2 {
  x: number;
  y: number;
}

/** An orthonormal frame on a plane. Counter-clockwise in (u, v) means counter-clockwise about `n`. */
export interface Basis {
  origin: Vector3;
  u: Vector3;
  v: Vector3;
  n: Vector3;
}

export function makeBasis(n: Vector3, origin: Vector3): Basis {
  const ref = Math.abs(n.z) < 0.9 ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0);
  const u = new Vector3().crossVectors(ref, n).normalize();
  const v = new Vector3().crossVectors(n, u);
  return { origin, u, v, n };
}

export function to2D(b: Basis, p: Vector3): Vec2 {
  const dx = p.x - b.origin.x;
  const dy = p.y - b.origin.y;
  const dz = p.z - b.origin.z;
  return {
    x: dx * b.u.x + dy * b.u.y + dz * b.u.z,
    y: dx * b.v.x + dy * b.v.y + dz * b.v.z,
  };
}

export function from2D(b: Basis, p: Vec2): Vector3 {
  return b.origin.clone().addScaledVector(b.u, p.x).addScaledVector(b.v, p.y);
}

/**
 * An orthonormal frame for drawing on a plane with normal `n`, so that sides stick to the axes:
 * - When `n` is (nearly) axis-aligned, `u`/`v` are the two world axes other than `n`, in X, Y, Z
 *   order, so a rectangle on the ground has sides along X and Y.
 * - On a tilted plane (a sloped roof) `u` is the line where the plane meets the vertical plane
 *   through the red or green axis, so seen from above it runs exactly along that axis; `v` is
 *   perpendicular to it in the plane. The axis is the one the plane slopes least along (red when
 *   they tie). `u` keeps the direction `makeBasis` gives it, so a plane tilted about one
 *   axis is framed as before.
 * - On a vertical plane, which has no such line, `makeBasis` gives horizontal and vertical.
 */
export function drawingBasis(n: Vector3, origin: Vector3): Basis {
  const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
  const i = axes.findIndex((a) => Math.abs(a.dot(n)) > 1 - PARALLEL_EPS);
  if (i >= 0) {
    const [u, v] = axes.filter((_, k) => k !== i) as [Vector3, Vector3];
    const flip = u.clone().cross(v).dot(n) < 0;
    return { origin, u, v: flip ? v.clone().negate() : v, n };
  }
  const level = makeBasis(n, origin);
  if (Math.abs(n.z) < 1e-6) return level;
  // The plane's line in the vertical plane through X (y fixed) or through Y (x fixed).
  const u = Math.abs(n.x) <= Math.abs(n.y) ? new Vector3(n.z, 0, -n.x) : new Vector3(0, n.z, -n.y);
  u.normalize();
  if (u.dot(level.u) < 0) u.negate();
  return { origin, u, v: new Vector3().crossVectors(n, u), n };
}

export function loopTo2D(b: Basis, loop: readonly Vertex[]): Vec2[] {
  return loop.map((v) => to2D(b, v.position));
}

/** Positive for counter-clockwise polygons. */
export function signedArea(poly: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    s += p.x * q.y - q.x * p.y;
  }
  return s / 2;
}

export function pointInPolygon(pt: Vec2, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** A point well inside a simple polygon: the middle of its widest scan-line span. */
export function interiorPoint(poly: readonly Vec2[]): Vec2 {
  const ys = [...new Set(poly.map((p) => p.y))].sort((a, b) => a - b);
  let best: Vec2 | null = null;
  let bestWidth = 0;
  for (let i = 0; i + 1 < ys.length; i++) {
    // Corners level but for rounding make a band whose middle is on the outline, not inside it.
    if (ys[i + 1]! - ys[i]! < POINT_EPS) continue;
    const y = (ys[i]! + ys[i + 1]!) / 2;
    const xs: number[] = [];
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k]!;
      const b = poly[(k + 1) % poly.length]!;
      if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const w = xs[k + 1]! - xs[k]!;
      if (w > bestWidth) {
        bestWidth = w;
        best = { x: (xs[k]! + xs[k + 1]!) / 2, y };
      }
    }
  }
  if (best) return best;
  const c = { x: 0, y: 0 };
  for (const p of poly) {
    c.x += p.x / poly.length;
    c.y += p.y / poly.length;
  }
  return c;
}

// ------------------------------------------------------------------ planes

export interface PlaneDef {
  n: Vector3;
  d: number;
}

export function samePlane(a: PlaneDef, b: PlaneDef): boolean {
  const cross = new Vector3().crossVectors(a.n, b.n).length();
  if (cross > PARALLEL_EPS) return false;
  const sign = a.n.dot(b.n) >= 0 ? 1 : -1;
  return Math.abs(a.d - sign * b.d) < PLANE_EPS;
}

export function faceInPlane(f: Face, plane: PlaneDef): boolean {
  return samePlane({ n: f.normal, d: f.d }, plane);
}

export function onPlane(p: Vector3, plane: PlaneDef): boolean {
  return Math.abs(plane.n.dot(p) - plane.d) < PLANE_EPS;
}

/**
 * Which side of a plane is the "front" of a new face: up for anything that is not
 * vertical, towards -Y for walls running along X, and towards +X otherwise.
 */
export function canonicalFront(n: Vector3): Vector3 {
  const out = n.clone();
  if (Math.abs(n.z) > 1e-6) return n.z > 0 ? out : out.negate();
  if (Math.abs(n.y) > 1e-6) return n.y < 0 ? out : out.negate();
  return n.x > 0 ? out : out.negate();
}

// ---------------------------------------------------------------- segments

/** Distance from `p` to segment `a`–`b`, and the parameter of the closest point. */
export function pointSegment(p: Vector3, a: Vector3, b: Vector3): { dist: number; t: number } {
  const ab = new Vector3().subVectors(b, a);
  const len2 = ab.lengthSq();
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, new Vector3().subVectors(p, a).dot(ab) / len2));
  const closest = a.clone().addScaledVector(ab, t);
  return { dist: closest.distanceTo(p), t };
}

/**
 * Intersection point of two segments when it is a single point that lies on both.
 * Parallel or skew segments return null (collinear overlaps are handled by vertex splitting).
 */
export function segmentIntersection(a1: Vector3, a2: Vector3, b1: Vector3, b2: Vector3): Vector3 | null {
  const d1 = new Vector3().subVectors(a2, a1);
  const d2 = new Vector3().subVectors(b2, b1);
  const cross = new Vector3().crossVectors(d1, d2);
  const denom = cross.lengthSq();
  if (denom < 1e-18) return null;
  const w = new Vector3().subVectors(b1, a1);
  const t = new Vector3().crossVectors(w, d2).dot(cross) / denom;
  const s = new Vector3().crossVectors(w, d1).dot(cross) / denom;
  if (t < 0 || t > 1 || s < 0 || s > 1) return null;
  const p = a1.clone().addScaledVector(d1, t);
  const q = b1.clone().addScaledVector(d2, s);
  return p.distanceTo(q) < POINT_EPS ? p.add(q).multiplyScalar(0.5) : null;
}

/** True when `p` lies on the edge, not at either endpoint. */
export function strictlyInsideEdge(p: Vector3, e: Edge): boolean {
  const { dist, t } = pointSegment(p, e.start.position, e.end.position);
  if (dist >= POINT_EPS) return false;
  const len = e.length();
  return t * len > POINT_EPS && (1 - t) * len > POINT_EPS;
}

// ------------------------------------------------------------------- loops

export function loopHasEdge(loop: readonly Vertex[], e: Edge): boolean {
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i]!;
    const b = loop[(i + 1) % loop.length]!;
    if ((a === e.start && b === e.end) || (a === e.end && b === e.start)) return true;
  }
  return false;
}

export function sameVertexCycle(a: readonly Vertex[], b: readonly Vertex[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((v) => set.has(v));
}
