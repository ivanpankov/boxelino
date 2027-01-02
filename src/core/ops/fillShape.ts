import { Vector3 } from 'three';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import { faceInPlane, interiorPoint, loopTo2D, makeBasis, onPlane, pointInPolygon, pointSegment } from '../geometry';
import { PLANE_EPS, POINT_EPS } from '../tolerance';
import type { Vertex } from '../Vertex';
import { findVertexAt } from './addEdge';
import { rebuildRegions } from './regions';

/**
 * Gives a face to a closed shape that was drawn and has none. A new edge makes the faces it closes
 * as it is drawn, but drawing over an edge that is already there does not, so a shape traced over
 * existing edges, such as the top of an open box, would stay empty.
 *
 * Call it after drawing the shape through `corners`. It does nothing unless the outline is a flat
 * loop of edges that does not touch itself, with no face inside it.
 */
export function fillShape(entities: Entities, corners: readonly Vector3[]): Face[] {
  const loop = outline(entities, corners);
  if (!loop) return [];

  const normal = newell(loop);
  if (normal.length() < POINT_EPS) return [];
  normal.normalize();
  const plane = { n: normal, d: normal.dot(loop[0]!.position) };
  if (!loop.every((v) => onPlane(v.position, plane))) return [];

  const basis = makeBasis(normal, loop[0]!.position);
  if (hasFaceInside(entities, loop, plane, basis)) return [];
  return rebuildRegions(entities, plane, basis, [{ outer: loop, inner: [] }], []);
}

/**
 * The vertices all round the shape, including those part-way along a side, or null if an edge is
 * missing or the outline comes back to a vertex.
 */
function outline(entities: Entities, corners: readonly Vector3[]): Vertex[] | null {
  const ends = corners.map((p) => findVertexAt(entities, p));
  if (ends.some((v) => !v)) return null;

  const loop: Vertex[] = [];
  for (let i = 0; i < ends.length; i++) {
    const a = ends[i]!.position;
    const b = ends[(i + 1) % ends.length]!.position;
    const side = [...entities.spatialHash.verticesNearSegment(a, b, POINT_EPS)]
      .filter((v) => pointSegment(v.position, a, b).dist < POINT_EPS && v !== ends[(i + 1) % ends.length])
      .sort((p, q) => p.position.distanceToSquared(a) - q.position.distanceToSquared(a));
    for (const v of side) if (loop.at(-1) !== v) loop.push(v);
  }
  if (loop.length > 1 && loop.at(-1) === loop[0]) loop.pop();

  if (loop.length < 3 || new Set(loop).size !== loop.length) return null;
  return loop.every((v, i) => entities.edgeBetween(v, loop[(i + 1) % loop.length]!)) ? loop : null;
}

function newell(loop: readonly Vertex[]): Vector3 {
  const sum = new Vector3();
  for (let i = 0; i < loop.length; i++) {
    sum.add(new Vector3().crossVectors(loop[i]!.position, loop[(i + 1) % loop.length]!.position));
  }
  return sum;
}

/** Whether a face in the plane of the shape lies within it. A face around it, as round a hole, does not. */
function hasFaceInside(
  entities: Entities,
  loop: readonly Vertex[],
  plane: { n: Vector3; d: number },
  basis: ReturnType<typeof makeBasis>,
): boolean {
  const shape = loopTo2D(basis, loop);
  const onShape = new Set(loop);
  const min = loop[0]!.position.clone();
  const max = loop[0]!.position.clone();
  for (const v of loop) {
    min.min(v.position);
    max.max(v.position);
  }
  for (const face of entities.spatialHash.facesNear(min, max, PLANE_EPS)) {
    if (!faceInPlane(face, plane)) continue;
    const corners = loopTo2D(basis, face.outer);
    const within = face.outer.every((v, i) => onShape.has(v) || pointInPolygon(corners[i]!, shape));
    if (within && pointInPolygon(interiorPoint(corners), shape)) return true;
  }
  return false;
}
