import type { Vector3 } from 'three';
import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import { pointSegment, segmentIntersection, strictlyInsideEdge } from '../geometry';
import { POINT_EPS } from '../tolerance';
import type { Vertex } from '../Vertex';
import { findFaces } from './findFaces';
import { insertVertexInEdge } from './splitEdge';

export interface AddEdgeResult {
  /** The new edges. A line that crosses or touches existing geometry becomes several. */
  edges: Edge[];
  faces: Face[];
}

export function findVertexAt(entities: Entities, p: Vector3): Vertex | undefined {
  for (const v of entities.spatialHash.verticesNear(p, POINT_EPS)) if (v.position.distanceTo(p) < POINT_EPS) return v;
  return undefined;
}

/**
 * Draws a straight line: endpoints merge with existing vertices, existing edges are split where the
 * line ends on them or crosses them, overlaps with existing edges are reused, and `findFaces` runs
 * for every new edge.
 */
export function addEdge(entities: Entities, p1: Vector3, p2: Vector3): AddEdgeResult {
  const result: AddEdgeResult = { edges: [], faces: [] };
  if (p1.distanceTo(p2) < POINT_EPS) return result;

  // Points along the line where it must be cut, in order from p1 to p2.
  const cuts: { t: number; p: Vector3 }[] = [];
  const addCut = (p: Vector3) => {
    if (p.distanceTo(p1) < POINT_EPS || p.distanceTo(p2) < POINT_EPS) return;
    if (cuts.some((c) => c.p.distanceTo(p) < POINT_EPS)) return;
    cuts.push({ t: p.distanceTo(p1), p: p.clone() });
  };
  for (const v of entities.spatialHash.verticesNearSegment(p1, p2, POINT_EPS)) {
    if (pointSegment(v.position, p1, p2).dist < POINT_EPS) addCut(v.position);
  }
  for (const x of entities.spatialHash.edgesNear(p1, p2, POINT_EPS)) {
    const hit = segmentIntersection(p1, p2, x.start.position, x.end.position);
    if (hit && strictlyInsideEdge(hit, x)) addCut(hit);
  }
  cuts.sort((a, b) => a.t - b.t);

  const chain = [p1, ...cuts.map((c) => c.p), p2].map((p) => vertexAt(entities, p));
  for (let i = 0; i + 1 < chain.length; i++) {
    const a = chain[i]!;
    const b = chain[i + 1]!;
    if (a === b) continue;
    const reused = entities.edgeBetween(a, b);
    if (reused) {
      result.edges.push(reused); // overlaps an existing edge
      continue;
    }
    // One edge at a time: each new edge splits at most one cell, which keeps findFaces exact.
    const edge = entities.addEdge(a, b);
    result.edges.push(edge);
    result.faces.push(...findFaces(entities, edge));
  }
  return result;
}

/** The vertex at `p`, created if needed, and cut into every edge that passes through it. */
function vertexAt(entities: Entities, p: Vector3): Vertex {
  const v = findVertexAt(entities, p) ?? entities.addVertex(p);
  for (const x of [...entities.spatialHash.edgesNear(v.position, v.position, POINT_EPS)]) {
    if (!x.has(v) && strictlyInsideEdge(v.position, x)) insertVertexInEdge(entities, x, v);
  }
  return v;
}
