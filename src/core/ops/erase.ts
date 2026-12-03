import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import { mergeCoplanar } from './mergeCoplanar';

/**
 * Erases edges. Faces on an erased edge are removed, and the faces of every plane it touched are
 * rebuilt from what remains: two faces split by the edge merge back into one, a hole whose boundary
 * is broken disappears, and more complex splits (bridges, touching islands) unwind the same way they
 * were built. Vertices left without edges are removed.
 */
export function eraseEdges(entities: Entities, edges: Iterable<Edge>): void {
  for (const e of [...edges]) {
    if (entities.edges.has(e.id)) eraseEdge(entities, e);
  }
}

function eraseEdge(entities: Entities, e: Edge): void {
  const curveId = e.curveId;
  mergeCoplanar(entities, e);
  if (curveId && ![...entities.edges.values()].some((x) => x.curveId === curveId)) entities.removeCurve(curveId);
}

/** Deletes faces only, keeping their edges. */
export function eraseFaces(entities: Entities, faces: Iterable<Face>): void {
  for (const f of [...faces]) if (entities.faces.has(f.id)) entities.removeFace(f);
}
