import { ShapeUtils, Vector2 } from 'three';
import type { Face } from '../Face';
import type { Vertex } from '../Vertex';
import { makeBasis } from '../geometry';

/**
 * Appends the triangles of a face (with its holes) to `positions` and `normals`, three
 * vertices per triangle, counter-clockwise about the face normal. The renderer and
 * export both use it, so what is drawn is what is exported. With `sources`, the kernel
 * vertex each emitted point comes from is appended to it (for smooth shading).
 */
export function triangulate(face: Face, positions: number[], normals: number[], sources?: Vertex[]): void {
  const basis = makeBasis(face.normal, face.outer[0]!.position);
  if (!face.inner.length && fanConvex(face, basis, positions, normals, sources)) return;
  const to2D = (loop: typeof face.outer) =>
    loop.map((vertex) => {
      const delta = vertex.position.clone().sub(basis.origin);
      return new Vector2(delta.dot(basis.u), delta.dot(basis.v));
    });
  const contour = to2D(face.outer);
  const holes = face.inner.map(to2D);
  // Most faces are convex with no holes (rectangles, circle caps, cylinder sides): a fan from the
  // first corner triangulates them exactly, much faster than the general earcut.
  const triangles =
    !holes.length && isConvex(contour) ? fan(contour.length) : ShapeUtils.triangulateShape(contour, holes);
  const points = [...contour, ...holes.flat()];
  const vertices = sources ? [...face.outer, ...face.inner.flat()] : null;
  const { x: nx, y: ny, z: nz } = face.normal;
  for (const [i, j, k] of triangles) {
    let ia = i!;
    let ib = j!;
    const ic = k!;
    const pa = points[ia]!;
    const pb = points[ib]!;
    const pc = points[ic]!;
    if ((pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x) < 0) [ia, ib] = [ib, ia];
    for (const index of [ia, ib, ic]) {
      const point = points[index]!;
      if (vertices) sources!.push(vertices[index]!);
      positions.push(
        basis.origin.x + basis.u.x * point.x + basis.v.x * point.y,
        basis.origin.y + basis.u.y * point.x + basis.v.y * point.y,
        basis.origin.z + basis.u.z * point.x + basis.v.z * point.y,
      );
      normals.push(nx, ny, nz);
    }
  }
}

/**
 * The same triangles as `triangulate`, indexed: appends each corner of the face once (outer loop,
 * then each hole, in loop order) to `positions` and `normals`, and each triangle as three
 * indices, offset by `offset`, to `indices`. Corners are not shared between faces. Expanding the
 * indices gives exactly `triangulate`'s positions, so what is drawn is still what is exported.
 * Returns the number of corners appended.
 */
export function triangulateIndexed(
  face: Face,
  positions: number[],
  normals: number[],
  indices: number[],
  offset: number,
): number {
  const basis = makeBasis(face.normal, face.outer[0]!.position);
  const corners = face.inner.length ? [...face.outer, ...face.inner.flat()] : face.outer;
  const n = corners.length;
  if (xs.length < n) {
    xs = new Float64Array(n * 2);
    ys = new Float64Array(n * 2);
  }
  const { origin, u, v } = basis;
  for (let i = 0; i < n; i++) {
    const p = corners[i]!.position;
    const dx = p.x - origin.x;
    const dy = p.y - origin.y;
    const dz = p.z - origin.z;
    xs[i] = dx * u.x + dy * u.y + dz * u.z;
    ys[i] = dx * v.x + dy * v.y + dz * v.z;
  }
  // A convex face without holes is a fan from the first corner; anything else goes to earcut,
  // as in `triangulate`.
  let triangles: number[][] | null = null;
  if (face.inner.length || !convexLoop(face.outer.length)) {
    const loop = (start: number, count: number) =>
      Array.from({ length: count }, (_, i) => new Vector2(xs[start + i]!, ys[start + i]!));
    const holes: Vector2[][] = [];
    let start = face.outer.length;
    for (const inner of face.inner) {
      holes.push(loop(start, inner.length));
      start += inner.length;
    }
    triangles = ShapeUtils.triangulateShape(loop(0, face.outer.length), holes);
  }

  const { x: nx, y: ny, z: nz } = face.normal;
  for (let i = 0; i < n; i++) {
    const x = xs[i]!;
    const y = ys[i]!;
    positions.push(origin.x + u.x * x + v.x * y, origin.y + u.y * x + v.y * y, origin.z + u.z * x + v.z * y);
    normals.push(nx, ny, nz);
  }
  const emit = (i: number, j: number, k: number) => {
    let ia = i;
    let ib = j;
    if ((xs[ib]! - xs[ia]!) * (ys[k]! - ys[ia]!) - (ys[ib]! - ys[ia]!) * (xs[k]! - xs[ia]!) < 0) [ia, ib] = [ib, ia];
    indices.push(offset + ia, offset + ib, offset + k);
  };
  if (triangles) for (const [i, j, k] of triangles) emit(i!, j!, k!);
  else for (let i = 1; i + 1 < face.outer.length; i++) emit(0, i, i + 1);
  return n;
}

/** The convexity test of `fanConvex`, over the first `n` plane coordinates in `xs` and `ys`. */
function convexLoop(n: number): boolean {
  if (n < 3) return false;
  let sign = 0;
  let turning = 0;
  for (let i = 0; i < n; i++) {
    const a = i;
    const b = (i + 1) % n;
    const c = (i + 2) % n;
    const cross = (xs[b]! - xs[a]!) * (ys[c]! - ys[b]!) - (ys[b]! - ys[a]!) * (xs[c]! - xs[b]!);
    if (Math.abs(cross) < 1e-9) return false;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
    turning += Math.atan2(cross, (xs[b]! - xs[a]!) * (xs[c]! - xs[b]!) + (ys[b]! - ys[a]!) * (ys[c]! - ys[b]!));
  }
  return Math.abs(Math.abs(turning) - 2 * Math.PI) < 1e-6;
}

/** True for a simple, strictly convex polygon (turning one way at every corner, no repeated corner). */
function isConvex(poly: readonly Vector2[]): boolean {
  const n = poly.length;
  if (n < 3) return false;
  let sign = 0;
  let turning = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    const c = poly[(i + 2) % n]!;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-9) return false; // a straight or doubled-back corner: leave it to earcut
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
    turning += Math.atan2(cross, (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y));
  }
  // A star polygon also turns one way at every corner, but goes round more than once.
  return Math.abs(Math.abs(turning) - 2 * Math.PI) < 1e-6;
}

function fan(n: number): number[][] {
  const out: number[][] = [];
  for (let i = 1; i + 1 < n; i++) out.push([0, i, i + 1]);
  return out;
}

/** Plane coordinates of the outer loop, reused from face to face (opening a file triangulates every face). */
let xs = new Float64Array(64);
let ys = new Float64Array(64);

/**
 * The fan of a convex face without holes, with the same arithmetic as the general path but no
 * allocation per corner. False (and nothing appended) when the face is not convex.
 */
function fanConvex(
  face: Face,
  basis: ReturnType<typeof makeBasis>,
  positions: number[],
  normals: number[],
  sources?: Vertex[],
): boolean {
  const loop = face.outer;
  const n = loop.length;
  if (n < 3) return false;
  if (xs.length < n) {
    xs = new Float64Array(n * 2);
    ys = new Float64Array(n * 2);
  }
  const { origin, u, v } = basis;
  for (let i = 0; i < n; i++) {
    const p = loop[i]!.position;
    const dx = p.x - origin.x;
    const dy = p.y - origin.y;
    const dz = p.z - origin.z;
    xs[i] = dx * u.x + dy * u.y + dz * u.z;
    ys[i] = dx * v.x + dy * v.y + dz * v.z;
  }
  if (!convexLoop(n)) return false;

  const { x: nx, y: ny, z: nz } = face.normal;
  const emit = (index: number) => {
    if (sources) sources.push(loop[index]!);
    const x = xs[index]!;
    const y = ys[index]!;
    positions.push(origin.x + u.x * x + v.x * y, origin.y + u.y * x + v.y * y, origin.z + u.z * x + v.z * y);
    normals.push(nx, ny, nz);
  };
  for (let i = 1; i + 1 < n; i++) {
    let ia = 0;
    let ib = i;
    const ic = i + 1;
    if ((xs[ib]! - xs[ia]!) * (ys[ic]! - ys[ia]!) - (ys[ib]! - ys[ia]!) * (xs[ic]! - xs[ia]!) < 0) [ia, ib] = [ib, ia];
    emit(ia);
    emit(ib);
    emit(ic);
  }
  return true;
}
