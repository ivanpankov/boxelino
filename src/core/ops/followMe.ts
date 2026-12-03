import { Vector3 } from 'three';
import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import { loopTo2D, makeBasis, pointInPolygon, pointSegment, to2D } from '../geometry';
import { POINT_EPS } from '../tolerance';
import type { Vertex } from '../Vertex';
import { orderChain } from './offset';

/** How closely the profile must be perpendicular to the first path segment (|cos| of the angle between the profile normal and the segment). */
const PERPENDICULAR = 0.9;

export interface FollowMeResult {
  faces: Face[];
}

/**
 * Sweeps `profile` along a chain of edges. At each path vertex the profile sits on the bisecting
 * plane (a mitre) and consecutive sections are joined by side faces. A closed path joins the last
 * section to the first and consumes the profile face; an open path keeps the profile as a cap at the
 * start and adds one at the end, so the result is a closed solid. Side edges along curve segments are
 * soft. Edges of the profile that the sweep moved away from are removed, unless a face or the path
 * uses them.
 *
 * The profile plane must contain a path vertex (an end of an open path) and be roughly
 * perpendicular to the path there. Returns null, changing nothing, when it is not.
 */
export function followMe(entities: Entities, profile: Face, pathEdges: readonly Edge[]): FollowMeResult | null {
  const chain = orderChain(pathEdges);
  if (!chain || chain.vertices.length < 2) return null;

  const normal = profile.normal.clone().normalize();
  const closed = chain.closed;
  const ordered = orderFromProfile(chain.vertices, closed, profile);
  if (!ordered) return null;

  // Where the path runs straight on, such as where drawing the profile split a side, there
  // is no section: one closer to a corner than the profile is wide would cross its mitre.
  // The start and the ends of an open path always have one.
  const vertices = ordered.filter((v, i) => {
    if (i === 0 || (!closed && i === ordered.length - 1)) return true;
    return !runsStraight(ordered[i - 1]!, v, ordered[(i + 1) % ordered.length]!);
  });

  // The corners inside one curve. Read before any point is skipped, from the path's own edges.
  const smoothCorners = new Set(
    ordered.filter((v, i) => {
      if (!closed && (i === 0 || i === ordered.length - 1)) return false;
      const a = entities.edgeBetween(ordered[(i - 1 + ordered.length) % ordered.length]!, v);
      const b = entities.edgeBetween(v, ordered[(i + 1) % ordered.length]!);
      return !!a?.curveId && a.curveId === b?.curveId;
    }),
  );

  const n = vertices.length;
  const pos = vertices.map((v) => v.position);
  const segCount = closed ? n : n - 1;
  const dirs: Vector3[] = [];
  for (let i = 0; i < segCount; i++) {
    const d = pos[(i + 1) % n]!.clone().sub(pos[i]!);
    if (d.length() < POINT_EPS) return null;
    dirs.push(d.normalize());
  }

  // Section plane normals: the bisector at every vertex, the segment direction at the ends of an open path.
  const planes: Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const prev = closed ? dirs[(i - 1 + segCount) % segCount]! : dirs[i - 1];
    const next = closed ? dirs[i % segCount]! : dirs[i];
    const m = (prev ?? next!).clone().add(next ?? prev!);
    if (m.length() < 1e-6) return null; // a hairpin has no mitre
    planes.push(m.normalize());
  }

  const loops = profile.loops();
  const profileEdges = (loop: Vertex[]) => loop.map((v, j) => entities.edgeBetween(v, loop[(j + 1) % loop.length]!));

  // Section points: slide each profile point along the segments, onto each mitre plane in turn.
  const slide = (q: Vector3, dir: Vector3, planeNormal: Vector3, through: Vector3): Vector3 =>
    q.clone().addScaledVector(dir, planeNormal.dot(through.clone().sub(q)) / planeNormal.dot(dir));
  const sectionCount = n; // closed: sections 0..n-1; open: 0..n-1 as well (n vertices)
  const points: Vector3[][][] = []; // [section][loop][vertex]
  points.push(loops.map((loop) => loop.map((v) => slide(v.position, dirs[0]!, planes[0]!, pos[0]!))));
  for (let i = 1; i < sectionCount; i++) {
    const before = points[i - 1]!;
    points.push(before.map((loop) => loop.map((q) => slide(q, dirs[i - 1]!, planes[i]!, pos[i]!))));
  }

  // Build the vertices. Section 0 reuses the profile's own vertices where they already lie on it.
  const sections: Vertex[][][] = points.map((section, i) =>
    section.map((loop, l) =>
      loop.map((p, j) => {
        const original = loops[l]![j]!;
        if (i === 0 && original.position.distanceTo(p) < POINT_EPS) return original;
        return entities.addVertex(p);
      }),
    ),
  );

  entities.removeFace(profile);

  const smoothAt = (edges: (Edge | undefined)[], j: number): boolean => {
    const a = edges[(j - 1 + edges.length) % edges.length];
    const b = edges[j];
    return !!a?.curveId && a.curveId === b?.curveId;
  };

  const ensure = (a: Vertex, b: Vertex, soft: boolean): void => {
    if (a === b) return;
    const edge = entities.edgeBetween(a, b) ?? entities.addEdge(a, b);
    if (soft && !edge.soft) entities.setEdgeFlags(edge, true, edge.hidden);
  };

  const result: FollowMeResult = { faces: [] };
  const handedness = Math.sign(normal.dot(dirs[0]!));
  const profileLoopEdges = loops.map(profileEdges);

  // Rings, then side faces.
  for (let i = 0; i < sectionCount; i++) {
    const soft = smoothCorners.has(vertices[i]!);
    sections[i]!.forEach((loop) => loop.forEach((v, j) => ensure(v, loop[(j + 1) % loop.length]!, soft)));
  }
  for (let i = 0; i < segCount; i++) {
    const next = (i + 1) % sectionCount;
    sections[i]!.forEach((loop, l) => {
      const other = sections[next]![l]!;
      const edges = profileLoopEdges[l]!;
      loop.forEach((a, j) => ensure(a, other[j]!, smoothAt(edges, j)));
      loop.forEach((a, j) => {
        const k = (j + 1) % loop.length;
        const quad = [a, loop[k]!, other[k]!, other[j]!];
        const along = other[j]!.position.clone().sub(a.position);
        const normalOut = loop[k]!.position.clone().sub(a.position).cross(along);
        if (normalOut.lengthSq() < 1e-12) return;
        // (b - a) × travel points out of the solid when the profile runs counter-clockwise
        // about the travel direction; the profile keeps that relation along the whole sweep.
        const flip = handedness < 0;
        if (flip) quad.reverse();
        result.faces.push(entities.addFace(quad, [], flip ? normalOut.negate().normalize() : normalOut.normalize()));
      });
    });
  }

  // Caps for an open path: outward is backwards at the start and forwards at the end.
  if (!closed) {
    const cap = (section: Vertex[][], outward: Vector3, reverse: boolean): void => {
      const ordered = section.map((loop) => (reverse ? [...loop].reverse() : [...loop]));
      result.faces.push(entities.addFace(ordered[0]!, ordered.slice(1), outward.clone()));
    };
    cap(sections[0]!, dirs[0]!.clone().negate(), handedness > 0);
    cap(sections[sectionCount - 1]!, dirs[segCount - 1]!.clone(), handedness < 0);
  }

  // Clear what is left of the old outline where the first section moved off it.
  const path = new Set(pathEdges);
  for (const edge of profileLoopEdges.flat()) {
    if (edge && !edge.faces.size && !path.has(edge)) entities.removeEdge(edge);
  }
  for (const v of loops.flat()) if (!v.edges.size) entities.removeVertex(v);
  return result;
}

/**
 * The path's vertices, in the order the sweep visits them, or null when it has nowhere to
 * start. It can start at a vertex in the profile's plane (an end of an open path) whose
 * first segment the profile faces. More than one can qualify, such as two corners of a
 * rectangle or both ends of a U, and starting away from the profile would carry that
 * gap along the whole sweep. So the one nearest the profile wins, then the segment the
 * profile faces most squarely. The order of the selected edges does not matter.
 */
function orderFromProfile(vertices: readonly Vertex[], closed: boolean, profile: Face): Vertex[] | null {
  const normal = profile.normal.clone().normalize();
  const n = vertices.length;
  let best: { start: number; step: number; distance: number; facing: number } | null = null;
  for (let start = 0; start < n; start++) {
    const from = vertices[start]!.position;
    if (Math.abs(normal.dot(from) - profile.d) >= 1e-3) continue;
    if (!closed && start !== 0 && start !== n - 1) continue;
    const distance = distanceToFace(profile, from);
    for (const step of [1, -1]) {
      if (!closed && (start + step < 0 || start + step >= n)) continue;
      const to = vertices[(start + step + n) % n]!.position;
      const facing = Math.abs(normal.dot(to.clone().sub(from).normalize()));
      if (facing < PERPENDICULAR) continue;
      const nearer = !best || distance < best.distance - POINT_EPS;
      const asNear = !!best && distance < best.distance + POINT_EPS;
      if (nearer || (asNear && facing > best!.facing)) best = { start, step, distance, facing };
    }
  }
  if (!best) return null;
  const { start, step } = best;
  return vertices.map((_, i) => vertices[(start + step * i + n) % n]!);
}

/** Whether the path passes through `v` without turning or doubling back. */
function runsStraight(before: Vertex, v: Vertex, after: Vertex): boolean {
  const into = v.position.clone().sub(before.position).normalize();
  const out = after.position.clone().sub(v.position).normalize();
  return into.dot(out) > 0 && into.cross(out).length() < 1e-6;
}

/** The distance from a point in the face's plane to the face: zero on it, and from a hole, the distance to its rim. */
function distanceToFace(face: Face, p: Vector3): number {
  const basis = makeBasis(face.normal, face.outer[0]!.position);
  const q = to2D(basis, p);
  const inside =
    pointInPolygon(q, loopTo2D(basis, face.outer)) &&
    !face.inner.some((hole) => pointInPolygon(q, loopTo2D(basis, hole)));
  if (inside) return 0;
  return Math.min(
    ...face
      .loops()
      .flatMap((loop) => loop.map((v, i) => pointSegment(p, v.position, loop[(i + 1) % loop.length]!.position).dist)),
  );
}
