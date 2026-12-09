import {
  type Basis,
  faceInPlane,
  interiorPoint,
  loopTo2D,
  makeBasis,
  pointInPolygon,
  pointSegment,
  sameVertexCycle,
} from '../geometry';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import { POINT_EPS } from '../tolerance';
import type { Vertex } from '../Vertex';
import { addEdge, findVertexAt } from './addEdge';
import { reverseFace } from './reverseFace';
import type { LooseGeometry } from './copy';

/** Adds loose geometry, reusing coincident points and edges and letting addEdge split intersections. */
export function insertGeometry(entities: Entities, geometry: LooseGeometry): void {
  const facesBefore = new Set(entities.faces.values());
  const vertexMap = new Map<Vertex, Vertex>();
  const curveMap = new Map<string, string>();
  for (const curve of geometry.curves) {
    const added = entities.addCurve(curve.kind, curve.center, curve.normal, curve.radius);
    curveMap.set(curve.id, added.id);
  }

  for (const source of geometry.edges) {
    const existingIds = new Set(entities.edges.keys());
    const result = addEdge(entities, source.start.position, source.end.position);
    for (const edge of result.edges) {
      if (existingIds.has(edge.id)) continue;
      entities.setEdgeFlags(edge, source.soft, source.hidden);
      entities.setEdgeCurveId(edge, source.curveId ? curveMap.get(source.curveId) : undefined);
    }
    vertexMap.set(
      source.start,
      findVertexAt(entities, source.start.position) ?? entities.addVertex(source.start.position),
    );
    vertexMap.set(source.end, findVertexAt(entities, source.end.position) ?? entities.addVertex(source.end.position));
  }

  for (const source of geometry.vertices) {
    if (!vertexMap.has(source)) {
      vertexMap.set(source, findVertexAt(entities, source.position) ?? entities.addVertex(source.position));
    }
  }

  const placed = new Set<Face>();
  for (const source of geometry.faces) {
    const outer = expandLoop(entities, source.outer, vertexMap);
    const inner = source.inner.map((loop) => expandLoop(entities, loop, vertexMap));
    ensureLoopEdges(entities, outer);
    for (const loop of inner) ensureLoopEdges(entities, loop);

    let target = [...entities.faces.values()].find((face) => sameFaceLoops(face, outer, inner));
    // Where existing edges already cut the region into faces, those faces stand in for it.
    if (!target && isSubdivided(entities, outer, inner, source.normal)) continue;
    if (!target) target = entities.addFace(outer, inner, source.normal);
    // A face that the edges made on their own gets the side the source had as its front: the
    // kernel picks "up" or a canonical side, which would turn half a box inside out.
    else if (target.normal.dot(source.normal) < 0) reverseFace(entities, target);
    entities.setFaceMaterials(target, source.frontMaterial, source.backMaterial);
    placed.add(target);
  }
  removeFacesOverHoles(entities, placed, facesBefore);
  removeFacesInsideSolids(entities, placed, facesBefore);
}

/**
 * Inserting a solid's edges one at a time can close a loop that lies inside it (the ring of edges
 * between two rounded strips, a latitude of a sphere), and the loop makes a face there. A face this
 * insertion made on its own, none of the source's, whose every edge already has two placed faces is
 * such a face: inside the solid, it would leave its surface open to a slicer. It goes. Faces that were
 * there before, and source faces, are left alone.
 */
function removeFacesInsideSolids(entities: Entities, placed: ReadonlySet<Face>, before: ReadonlySet<Face>): void {
  for (const face of [...entities.faces.values()]) {
    if (before.has(face) || placed.has(face)) continue;
    const inside = face.loops().every((loop) =>
      loop.every((v, i) => {
        const edge = entities.edgeBetween(v, loop[(i + 1) % loop.length]!);
        return !!edge && [...edge.faces].filter((f) => placed.has(f)).length >= 2;
      }),
    );
    if (inside) entities.removeFace(face);
  }
}

/**
 * A hole's rim is a closed loop, so inserting its edges makes a face across it. A hole in the
 * source stays a hole: a face this insertion made on its own over a placed face's hole goes,
 * unless a source face stands for it. Faces that were there before are left alone.
 */
function removeFacesOverHoles(entities: Entities, placed: ReadonlySet<Face>, before: ReadonlySet<Face>): void {
  const holes = [...placed].flatMap((face) => face.inner);
  if (!holes.length) return;
  for (const face of [...entities.faces.values()]) {
    if (before.has(face) || placed.has(face)) continue;
    if (holes.some((hole) => sameVertexCycle(face.outer, hole))) entities.removeFace(face);
  }
}

export function expandLoop(entities: Entities, loop: Vertex[], vertexMap: Map<Vertex, Vertex>): Vertex[] {
  const expanded: Vertex[] = [];
  for (let i = 0; i < loop.length; i++) {
    const sourceA = loop[i]!;
    const sourceB = loop[(i + 1) % loop.length]!;
    const a = vertexMap.get(sourceA)!;
    const b = vertexMap.get(sourceB)!;
    const direction = b.position.clone().sub(a.position);
    const lengthSq = direction.lengthSq();
    const candidates = [...entities.spatialHash.verticesNearSegment(a.position, b.position, POINT_EPS)]
      .map((vertex) => ({ vertex, ...pointSegment(vertex.position, a.position, b.position) }))
      .filter(({ dist, t }) => dist < POINT_EPS && t >= 0 && t <= 1)
      .sort((left, right) => left.t - right.t)
      .map(({ vertex }) => vertex);
    if (!candidates.includes(a)) candidates.unshift(a);
    if (!candidates.includes(b)) candidates.push(b);
    if (lengthSq < POINT_EPS * POINT_EPS) continue;
    for (const vertex of candidates.slice(0, -1)) if (expanded.at(-1) !== vertex) expanded.push(vertex);
  }
  return expanded;
}

export function ensureLoopEdges(entities: Entities, loop: Vertex[]): void {
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i]!;
    const b = loop[(i + 1) % loop.length]!;
    if (!entities.edgeBetween(a, b)) addEdge(entities, a.position, b.position);
  }
}

export function sameFaceLoops(face: Face, outer: Vertex[], inner: Vertex[][]): boolean {
  return (
    sameVertexCycle(face.outer, outer) &&
    face.inner.length === inner.length &&
    inner.every((loop) => face.inner.some((existing) => sameVertexCycle(existing, loop)))
  );
}

/** True when an existing coplanar face lies inside the region bounded by `outer` and `inner`. */
export function isSubdivided(entities: Entities, outer: Vertex[], inner: Vertex[][], normal: Face['normal']): boolean {
  const basis: Basis = makeBasis(normal, outer[0]!.position);
  const outline = loopTo2D(basis, outer);
  const holes = inner.map((loop) => loopTo2D(basis, loop));
  const plane = { n: normal, d: normal.dot(outer[0]!.position) };
  for (const face of entities.faces.values()) {
    if (!faceInPlane(face, plane)) continue;
    const p = interiorPoint(loopTo2D(basis, face.outer));
    if (pointInPolygon(p, outline) && !holes.some((hole) => pointInPolygon(p, hole))) return true;
  }
  return false;
}
