import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import type { Vertex } from '../Vertex';

/**
 * Takes the spurs out of the loops of `faces`: a loop that goes along an edge and straight back
 * (`…, a, b, a, …`) is left over where a part of the face collapsed to nothing. The spur's edges
 * that no face uses any more are removed, and so are the vertices left without edges. A face that
 * has no area left is removed. A face that passes along one edge in both directions (a wall cut in
 * two, left joined by the edge it ran along) is split into the two faces it really is.
 */
export function trimSpurs(entities: Entities, faces: Iterable<Face>): void {
  const spurs: [Vertex, Vertex][] = [];
  for (const face of [...faces]) {
    if (!entities.faces.has(face.id)) continue;
    const dropped: [Vertex, Vertex][] = [];
    for (const loop of face.loops()) {
      for (let i = 0; i < loop.length && loop.length >= 3; ) {
        const n = loop.length;
        const before = loop[(i + n - 1) % n]!;
        if (before !== loop[(i + 1) % n]) {
          i++;
          continue;
        }
        dropped.push([loop[i]!, before]);
        for (const at of [i, (i + 1) % n].sort((a, b) => b - a)) loop.splice(at, 1);
        i = 0;
      }
    }
    if (dropped.length) {
      spurs.push(...dropped);
      if (face.outer.length < 3) {
        entities.removeFace(face);
        continue;
      }
      entities.markFaceModified(face);
      for (const [a, b] of dropped) {
        const edge = entities.edgeBetween(a, b);
        if (edge && !usesEdge(face, edge)) {
          entities.markEdgeModified(edge);
          edge.faces.delete(face);
        }
      }
    }
    spurs.push(...splitAtBridges(entities, face));
  }
  for (const [a, b] of spurs) {
    const edge = entities.edgeBetween(a, b);
    if (edge && edge.faces.size === 0) entities.removeEdge(edge);
    for (const v of [a, b]) if (entities.vertices.get(v.id) === v && v.edges.size === 0) entities.removeVertex(v);
  }
}

/**
 * Splits a face without holes whose outline goes along an edge and, later, back along it: the two
 * parts of the outline between the passes are two faces. Returns the bridge edges' ends, for tidying.
 */
function splitAtBridges(entities: Entities, face: Face): [Vertex, Vertex][] {
  const bridges: [Vertex, Vertex][] = [];
  const pending = [face];
  while (pending.length) {
    const current = pending.pop()!;
    if (current.inner.length || !entities.faces.has(current.id)) continue;
    const loop = current.outer;
    const n = loop.length;
    let found: [number, number] | undefined;
    for (let i = 0; i < n && !found; i++) {
      for (let j = i + 2; j < n; j++) {
        if (loop[j] === loop[(i + 1) % n] && loop[(j + 1) % n] === loop[i]) {
          found = [i, j];
          break;
        }
      }
    }
    if (!found) continue;
    const [i, j] = found;
    const first = loop.slice(i + 1, j);
    const second = [...loop.slice(j + 1), ...loop.slice(0, i)];
    if (first.length < 3 || second.length < 3) continue;
    const { id, normal, frontMaterial, backMaterial } = current;
    entities.removeFace(current);
    const a = entities.addFace(first, [], normal, id);
    const b = entities.addFace(second, [], normal);
    for (const piece of [a, b]) entities.setFaceMaterials(piece, frontMaterial, backMaterial);
    bridges.push([loop[i]!, loop[(i + 1) % n]!]);
    pending.push(a, b);
  }
  return bridges;
}

function usesEdge(face: Face, edge: Edge): boolean {
  return face.loops().some((loop) =>
    loop.some((a, i) => {
      const b = loop[(i + 1) % loop.length]!;
      return (a === edge.start && b === edge.end) || (a === edge.end && b === edge.start);
    }),
  );
}
