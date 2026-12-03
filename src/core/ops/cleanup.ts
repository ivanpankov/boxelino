import { Vector3 } from 'three';
import type { Entities } from '../Entities';
import type { Edge } from '../Edge';
import type { Vertex } from '../Vertex';
import { PARALLEL_EPS } from '../tolerance';

/**
 * Merges a vertex's two edges into one when it no longer serves a purpose: it has
 * exactly two edges, they are collinear, and they agree on soft/hidden/curve and on
 * which faces use them. Left over, for example, by erasing an edge that split a
 * straight side in two.
 */
export function removeCollinearVertices(entities: Entities, vertices: Iterable<Vertex>): void {
  for (const v of [...vertices]) {
    if (entities.vertices.has(v.id)) mergeIfCollinear(entities, v);
  }
}

function mergeIfCollinear(entities: Entities, v: Vertex): void {
  if (v.edges.size !== 2) return;
  const [e1, e2] = [...v.edges] as [Edge, Edge];
  const a = e1.other(v);
  const b = e2.other(v);
  if (a === b) return;
  if (e1.soft !== e2.soft || e1.hidden !== e2.hidden || e1.curveId !== e2.curveId) return;
  if (e1.faces.size !== e2.faces.size || ![...e1.faces].every((f) => e2.faces.has(f))) return;

  const d1 = new Vector3().subVectors(v.position, a.position).normalize();
  const d2 = new Vector3().subVectors(b.position, v.position).normalize();
  if (1 - d1.dot(d2) > PARALLEL_EPS) return;

  const faces = [...e1.faces];
  const merged = entities.addEdge(a, b);
  entities.setEdgeFlags(merged, e1.soft, e1.hidden);
  entities.setEdgeCurveId(merged, e1.curveId);
  for (const face of faces) {
    entities.markFaceModified(face);
    for (const loop of face.loops()) {
      const i = loop.indexOf(v);
      if (i >= 0) loop.splice(i, 1);
    }
    merged.faces.add(face);
  }
  entities.removeEdge(e1);
  entities.removeEdge(e2);
  entities.removeVertex(v);
}
