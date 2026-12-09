import { Vector3 } from 'three';

/**
 * The pure maths of a fillet: the wedge two faces make at an edge, the arc that rounds it, the rails
 * that carry the arc along the edge and the plane where two rounded edges meet. No `Entities` here, so
 * it runs on plain vectors.
 *
 * Words: the edge is a line; `uA` and `uB` are the unit directions from it into each of its two faces,
 * perpendicular to it. The wedge is the angle θ between them, 0 < θ < π. The ball of the fillet sits on
 * the bisector of the wedge and touches both faces.
 */

/** A wedge this close to flat (π) or to closed (0), in radians, has no fillet. */
export const FLAT_WEDGE = (0.5 * Math.PI) / 180;
export const SHARP_WEDGE = (5 * Math.PI) / 180;

export type WedgeKind = 'ok' | 'flat' | 'sharp';

/** The angle between two unit directions. */
export function wedgeAngle(uA: Vector3, uB: Vector3): number {
  return Math.acos(Math.max(-1, Math.min(1, uA.dot(uB))));
}

/** Whether a wedge can be rounded: `flat` is two faces in one plane, `sharp` two faces folded onto each other. */
export function wedgeKind(theta: number): WedgeKind {
  if (theta > Math.PI - FLAT_WEDGE) return 'flat';
  if (theta < SHARP_WEDGE) return 'sharp';
  return 'ok';
}

export interface Wedge {
  theta: number;
  /** Unit vector between `uA` and `uB`. */
  bisector: Vector3;
  /** Distance from the edge to where the arc touches each face: `r / tan(θ/2)`. */
  tangent: number;
  /** Distance from the edge to the ball's centre: `r / sin(θ/2)`. */
  centre: number;
}

/** The wedge of two faces for a radius, or null when it is flat or closed. */
export function wedgeOf(uA: Vector3, uB: Vector3, radius: number): Wedge | null {
  const theta = wedgeAngle(uA, uB);
  if (wedgeKind(theta) !== 'ok') return null;
  const bisector = uA.clone().add(uB).normalize();
  return { theta, bisector, tangent: radius / Math.tan(theta / 2), centre: radius / Math.sin(theta / 2) };
}

/**
 * The arc as offsets from the edge line, `segments + 1` points from the touch point on face A
 * (`tangent · uA`) to the one on face B, spaced uniformly in angle on a circle of `radius`. All of them
 * are perpendicular to the edge.
 */
export function arcOffsets(uA: Vector3, uB: Vector3, radius: number, segments: number): Vector3[] {
  const w = wedgeOf(uA, uB, radius);
  if (!w) return [];
  const centre = w.bisector.clone().multiplyScalar(w.centre);
  const a = uA.clone().multiplyScalar(w.tangent).sub(centre);
  const b = uB.clone().multiplyScalar(w.tangent).sub(centre);
  const phi = Math.PI - w.theta; // the angle the arc sweeps
  const out: Vector3[] = [];
  for (let k = 0; k <= segments; k++) {
    const s = k / segments;
    const p = a
      .clone()
      .multiplyScalar(Math.sin((1 - s) * phi))
      .addScaledVector(b, Math.sin(s * phi))
      .divideScalar(Math.sin(phi));
    out.push(p.add(centre));
  }
  return out;
}

export interface Line {
  point: Vector3;
  dir: Vector3;
}

/** A rail: the line parallel to the edge (direction `d`) that passes through `base + offset`. */
export function rail(base: Vector3, d: Vector3, offset: Vector3): Line {
  return { point: base.clone().add(offset), dir: d };
}

/** Where a line meets the plane `n · p = d`, or null when it runs along it. */
export function lineMeetsPlane(line: Line, n: Vector3, d: number): Vector3 | null {
  const denom = n.dot(line.dir);
  if (Math.abs(denom) < 1e-9) return null;
  const s = (d - n.dot(line.point)) / denom;
  return line.point.clone().addScaledVector(line.dir, s);
}

/** Distance from a point to an infinite line. */
export function distanceToLine(p: Vector3, line: Line): number {
  const w = p.clone().sub(line.point);
  return w.sub(line.dir.clone().multiplyScalar(w.dot(line.dir))).length();
}

/**
 * Where two lines meet, or null when they are parallel or miss each other by more than `tolerance`.
 * Returns the middle of their closest points.
 */
export function lineMeetsLine(a: Line, b: Line, tolerance: number): Vector3 | null {
  const w = a.point.clone().sub(b.point);
  const ab = a.dir.dot(b.dir);
  const denom = 1 - ab * ab;
  if (denom < 1e-12) return null;
  const aw = a.dir.dot(w);
  const bw = b.dir.dot(w);
  const s = (ab * bw - aw) / denom;
  const t = (bw - ab * aw) / denom;
  const p = a.point.clone().addScaledVector(a.dir, s);
  const q = b.point.clone().addScaledVector(b.dir, t);
  return p.distanceTo(q) <= tolerance ? p.add(q).multiplyScalar(0.5) : null;
}

export interface PlaneEq {
  n: Vector3;
  d: number;
}

/**
 * The plane where the rounded edges `d1` and `d2` (unit directions away from their shared vertex)
 * meet: through the point where the two cylinders' axes cross, with normal `d1 − d2`. Two cylinders
 * of one radius with crossing axes meet in planar curves, which is what makes the corner close.
 */
export function mitrePlane(axisPoint: Vector3, d1: Vector3, d2: Vector3): PlaneEq | null {
  const n = d1.clone().sub(d2);
  if (n.length() < 1e-9) return null;
  n.normalize();
  return { n, d: n.dot(axisPoint) };
}
