import { Matrix4, Vector3 } from 'three';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import { POINT_EPS } from '../tolerance';
import type { Vertex } from '../Vertex';
import { refitPlane } from './refitPlane';
import { reverseFace } from './reverseFace';
import { transformCurve } from './transformCurve';

interface FaceData {
  id: number;
  outer: Vertex[];
  inner: Vertex[][];
  normal: Vector3;
  front?: string;
  back?: string;
}

interface EdgeData {
  id: number;
  start: Vertex;
  end: Vertex;
  soft: boolean;
  hidden: boolean;
  curveId?: string;
}

/** Moves vertices, merges coincident topology, refits adjacent planes and reports non-planar faces. */
export function transformVertices(entities: Entities, vertices: Iterable<Vertex>, matrix: Matrix4): Face[] {
  const moving = new Set([...vertices].filter((vertex) => entities.vertices.get(vertex.id) === vertex));
  if (!moving.size) return [];

  const touchedFaces = new Set<number>();
  const original = new Map<Vertex, Vector3>();
  for (const vertex of moving) original.set(vertex, vertex.position.clone());
  transformCurves(entities, moving, matrix);
  for (const vertex of moving) {
    const target = vertex.position.clone().applyMatrix4(matrix);
    if (vertex.position.equals(target)) continue;
    for (const edge of vertex.edges) for (const face of edge.faces) touchedFaces.add(face.id);
    entities.moveVertex(vertex, target);
  }

  const merged = new Set<number>();
  for (const vertex of moving) {
    if (!entities.vertices.has(vertex.id) || original.get(vertex)!.equals(vertex.position)) continue;
    const candidate = [...entities.spatialHash.verticesNear(vertex.position, POINT_EPS)]
      .filter((other) => other !== vertex && other.position.distanceTo(vertex.position) < POINT_EPS)
      .sort((a, b) => a.id - b.id)[0];
    if (!candidate || merged.has(candidate.id) || merged.has(vertex.id)) continue;
    for (const edge of vertex.edges) for (const face of edge.faces) touchedFaces.add(face.id);
    for (const edge of candidate.edges) for (const face of edge.faces) touchedFaces.add(face.id);

    const source = moving.has(candidate) ? (candidate.id > vertex.id ? candidate : vertex) : vertex;
    const target = source === vertex ? candidate : vertex;
    mergeVertex(entities, source, target);
    merged.add(source.id);
  }

  const reflected = matrix.determinant() < 0;
  const affected = [...touchedFaces].flatMap((id) => {
    const face = entities.faces.get(id);
    return face ? [face] : [];
  });
  for (const face of affected) {
    if (reflected && face.vertexSet().size > 0 && [...face.vertexSet()].every((vertex) => moving.has(vertex))) {
      reverseFace(entities, face);
    }
    refitPlane(entities, face);
  }
  return affected.filter((face) => !isPlanar(face));
}

function transformCurves(entities: Entities, moving: Set<Vertex>, matrix: Matrix4): void {
  const curveIds = new Set(
    [...moving].flatMap((vertex) => [...vertex.edges].flatMap((edge) => (edge.curveId ? [edge.curveId] : []))),
  );
  for (const id of curveIds) {
    const curve = entities.curves.get(id);
    if (!curve) continue;
    const edges = [...entities.edges.values()].filter((edge) => edge.curveId === id);
    if (edges.every((edge) => moving.has(edge.start) && moving.has(edge.end))) {
      const transformed = transformCurve(curve, matrix);
      if (transformed) {
        entities.setCurveGeometry(curve, transformed.center, transformed.normal, transformed.radius);
      } else {
        for (const edge of edges) entities.setEdgeCurveId(edge, undefined);
        entities.removeCurve(id);
      }
      continue;
    }

    for (const edge of edges) {
      if (moving.has(edge.start) || moving.has(edge.end)) entities.setEdgeCurveId(edge, undefined);
    }
    if (![...entities.edges.values()].some((edge) => edge.curveId === id)) entities.removeCurve(id);
  }
}

function isPlanar(face: Face): boolean {
  const origin = face.outer[0]!.position;
  const d = face.normal.dot(origin);
  return face
    .loops()
    .every((loop) => loop.every((vertex) => Math.abs(face.normal.dot(vertex.position) - d) <= POINT_EPS));
}

function mergeVertex(entities: Entities, source: Vertex, target: Vertex): void {
  const incidentEdges = [...source.edges].map((edge): EdgeData => ({
    id: edge.id,
    start: edge.start,
    end: edge.end,
    soft: edge.soft,
    hidden: edge.hidden,
    ...(edge.curveId && { curveId: edge.curveId }),
  }));
  const incidentFaces = new Map<number, FaceData>();
  for (const edge of source.edges) {
    for (const face of edge.faces) {
      incidentFaces.set(face.id, {
        id: face.id,
        outer: [...face.outer],
        inner: face.inner.map((loop) => [...loop]),
        normal: face.normal.clone(),
        front: face.frontMaterial,
        back: face.backMaterial,
      });
    }
  }

  for (const face of incidentFaces.values()) {
    const current = entities.faces.get(face.id);
    if (current) entities.removeFace(current);
  }
  for (const edge of incidentEdges) {
    const current = entities.edges.get(edge.id);
    if (current) entities.removeEdge(current);
  }
  if (source.edges.size) throw new Error(`Cannot merge vertex ${source.id}: incident edges remain`);

  for (const edge of incidentEdges) {
    const a = edge.start === source ? target : edge.start;
    const b = edge.end === source ? target : edge.end;
    if (a === b) continue;
    let replacement = entities.edgeBetween(a, b);
    if (!replacement) replacement = entities.addEdge(a, b, edge.id);
    entities.setEdgeFlags(replacement, edge.soft, edge.hidden);
    entities.setEdgeCurveId(replacement, edge.curveId);
  }
  entities.removeVertex(source);

  for (const face of incidentFaces.values()) {
    const outer = collapseLoop(face.outer, source, target);
    const inner = face.inner.map((loop) => collapseLoop(loop, source, target)).filter((loop) => loop.length >= 3);
    if (outer.length < 3) continue;
    for (const loop of [outer, ...inner]) {
      for (let i = 0; i < loop.length; i++) {
        const a = loop[i]!;
        const b = loop[(i + 1) % loop.length]!;
        if (!entities.edgeBetween(a, b)) entities.addEdge(a, b);
      }
    }
    const rebuilt = entities.addFace(outer, inner, face.normal, face.id);
    entities.setFaceMaterials(rebuilt, face.front, face.back);
    refitPlane(entities, rebuilt);
  }
}

function collapseLoop(loop: Vertex[], source: Vertex, target: Vertex): Vertex[] {
  const result: Vertex[] = [];
  for (const vertex of loop) {
    const next = vertex === source ? target : vertex;
    if (result.at(-1) !== next) result.push(next);
  }
  if (result.length > 1 && result[0] === result.at(-1)) result.pop();
  return result;
}
