import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Vertex } from '../Vertex';

/**
 * Splits `edge` at `v` (a vertex that lies on it) into two edges, and inserts `v`
 * into every face loop that used the edge. Returns the two new edges; where an edge already joins
 * `v` to an end (a part of the edge that was folded onto it), that edge is the one returned.
 */
export function insertVertexInEdge(entities: Entities, edge: Edge, v: Vertex): [Edge, Edge] {
  const first = entities.edgeBetween(edge.start, v) ?? entities.addEdge(edge.start, v);
  const second = entities.edgeBetween(v, edge.end) ?? entities.addEdge(v, edge.end);
  for (const e of [first, second]) {
    entities.setEdgeFlags(e, edge.soft, edge.hidden);
    entities.setEdgeCurveId(e, edge.curveId);
  }

  for (const face of edge.faces) {
    entities.markFaceModified(face);
    for (const loop of face.loops()) {
      for (let i = 0; i < loop.length; i++) {
        const a = loop[i]!;
        const b = loop[(i + 1) % loop.length]!;
        if ((a === edge.start && b === edge.end) || (a === edge.end && b === edge.start)) {
          loop.splice(i + 1, 0, v);
          break;
        }
      }
    }
    first.faces.add(face);
    second.faces.add(face);
  }
  entities.removeEdge(edge);
  return [first, second];
}
