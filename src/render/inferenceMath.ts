import { Vector3, type Ray } from 'three';
import { makeBasis, pointInPolygon, pointSegment, to2D } from '../core/geometry';
import { PLANE_EPS } from '../core/tolerance';

/** Intersections closer than this (mm) count as touching. */
export const INTERSECT_TOL = 0.01;

/** Point on the line (`origin` + s·`dir`, `dir` unit length) that is closest to a ray, or null when the ray is parallel or points away. */
export function lineRayClosest(origin: Vector3, dir: Vector3, ray: Ray): Vector3 | null {
  const w = origin.clone().sub(ray.origin);
  const b = dir.dot(ray.direction);
  const d = dir.dot(w);
  const e = ray.direction.dot(w);
  const denom = 1 - b * b;
  if (denom < 1e-9) return null;
  const s = (b * e - d) / denom;
  const t = (e - b * d) / denom;
  return t > 0 ? origin.clone().addScaledVector(dir, s) : null;
}

/** Where two lines cross, or null when they are parallel or skew (miss by more than `tol`). */
export function lineLineIntersection(
  p1: Vector3,
  d1: Vector3,
  p2: Vector3,
  d2: Vector3,
  tol = INTERSECT_TOL,
): Vector3 | null {
  const w = p1.clone().sub(p2);
  const b = d1.dot(d2);
  const d = d1.dot(w);
  const e = d2.dot(w);
  const denom = 1 - b * b;
  if (denom < 1e-9) return null;
  const s = (b * e - d) / denom;
  const t = (e - b * d) / denom;
  const q1 = p1.clone().addScaledVector(d1, s);
  const q2 = p2.clone().addScaledVector(d2, t);
  return q1.distanceTo(q2) <= tol ? q1.add(q2).multiplyScalar(0.5) : null;
}

/** Where a line crosses the segment `a`–`b`, or null. */
export function lineSegmentIntersection(
  origin: Vector3,
  dir: Vector3,
  a: Vector3,
  b: Vector3,
  tol = INTERSECT_TOL,
): Vector3 | null {
  const len = a.distanceTo(b);
  if (len < tol) return null;
  const segDir = b.clone().sub(a).divideScalar(len);
  const w = origin.clone().sub(a);
  const bb = dir.dot(segDir);
  const d = dir.dot(w);
  const e = segDir.dot(w);
  const denom = 1 - bb * bb;
  if (denom < 1e-9) return null;
  const s = (bb * e - d) / denom;
  const t = (e - bb * d) / denom;
  if (t < -tol || t > len + tol) return null;
  const onLine = origin.clone().addScaledVector(dir, s);
  const onSegment = a.clone().addScaledVector(segDir, t);
  return onLine.distanceTo(onSegment) <= tol ? onLine.add(onSegment).multiplyScalar(0.5) : null;
}

export function parallelUnit(a: Vector3, b: Vector3): boolean {
  return new Vector3().crossVectors(a, b).length() < 1e-6;
}

/**
 * Whether `point` lies on the flat face with unit `normal` and outline `loops` (the outer loop,
 * then the holes), its edges included.
 */
export function onOutlinedFace(point: Vector3, normal: Vector3, loops: readonly (readonly Vector3[])[]): boolean {
  const origin = loops[0]?.[0];
  if (!origin || Math.abs(normal.dot(point.clone().sub(origin))) > PLANE_EPS) return false;
  for (const loop of loops)
    for (let i = 0; i < loop.length; i++)
      if (pointSegment(point, loop[i]!, loop[(i + 1) % loop.length]!).dist <= INTERSECT_TOL) return true;
  const basis = makeBasis(normal, origin);
  const at = to2D(basis, point);
  const [outer, ...holes] = loops.map((loop) => loop.map((v) => to2D(basis, v)));
  return pointInPolygon(at, outer!) && !holes.some((hole) => pointInPolygon(at, hole));
}
