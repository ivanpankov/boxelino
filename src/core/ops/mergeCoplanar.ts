import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import { makeBasis, samePlane } from '../geometry';
import { removeCollinearVertices } from './cleanup';
import { rebuildRegions } from './regions';

/**
 * Removes an edge between two (or more) coplanar faces, merging them back into one
 * region — or removing both if their outlines coincide — then merges any vertex left
 * collinear by the change. Used by Erase and by Push/Pull's zero-thickness rule.
 */
export function mergeCoplanar(entities: Entities, e: Edge): void {
  const groups: Face[][] = [];
  for (const f of e.faces) {
    const group = groups.find((g) => samePlane({ n: g[0]!.normal, d: g[0]!.d }, { n: f.normal, d: f.d }));
    if (group) group.push(f);
    else groups.push([f]);
  }

  const { start, end } = e;
  entities.removeEdge(e);
  for (const group of groups) {
    const plane = { n: group[0]!.normal, d: group[0]!.d };
    const basis = makeBasis(plane.n, group[0]!.outer[0]!.position);
    const footprint = group.map((f) => ({ outer: f.outer, inner: f.inner }));
    rebuildRegions(entities, plane, basis, footprint, group);
  }
  for (const v of [start, end]) if (v.edges.size === 0 && entities.vertices.has(v.id)) entities.removeVertex(v);
  removeCollinearVertices(entities, [start, end]);
}
