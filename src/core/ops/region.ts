import type { Edge } from '../Edge';
import { Entities } from '../Entities';
import type { Face } from '../Face';
import type { Vertex } from '../Vertex';

/**
 * Copies part of a container into a scratch container (`Entities.scratch`), for a live preview to
 * run a real kernel operation on. The copy holds the faces, the edges of their loops, the given loose
 * edges, their vertices and the curves those edges belong to, all under their own ids, with
 * positions, face materials, edge flags and curve ids. The source is only read, and nothing is
 * recorded, even inside a command.
 */
export function copyRegion(entities: Entities, faces: Iterable<Face>, edges: Iterable<Edge> = []): Entities {
  const copy = Entities.scratch(entities.registry, entities.firstFreeId);
  const faceList = [...faces].filter((face) => entities.faces.get(face.id) === face);
  const edgeSet = new Set([...edges].filter((edge) => entities.edges.get(edge.id) === edge));
  for (const face of faceList) {
    for (const loop of face.loops()) {
      for (let i = 0; i < loop.length; i++) {
        const edge = entities.edgeBetween(loop[i]!, loop[(i + 1) % loop.length]!);
        if (edge) edgeSet.add(edge);
      }
    }
  }

  const vertex = (source: Vertex): Vertex => copy.vertices.get(source.id) ?? copy.addVertex(source.position, source.id);
  for (const edge of edgeSet) {
    if (edge.curveId && !copy.curves.has(edge.curveId)) {
      const curve = entities.curves.get(edge.curveId);
      if (curve) copy.addCurve(curve.kind, curve.center, curve.normal, curve.radius, curve.id);
    }
    const added = copy.addEdge(vertex(edge.start), vertex(edge.end), edge.id);
    copy.setEdgeFlags(added, edge.soft, edge.hidden);
    if (edge.curveId && copy.curves.has(edge.curveId)) copy.setEdgeCurveId(added, edge.curveId);
  }
  for (const face of faceList) {
    const loop = (vertices: readonly Vertex[]) => vertices.map((v) => copy.vertices.get(v.id)!);
    const added = copy.addFace(loop(face.outer), face.inner.map(loop), face.normal, face.id);
    copy.setFaceMaterials(added, face.frontMaterial, face.backMaterial);
  }
  return copy;
}

/**
 * What a push of `face` can create, move or stretch: the face, every face that
 * shares a vertex with it, and every edge at its vertices. Copying this region and pushing the
 * copy gives the faces the push gives in the model, apart from cutting through or merging with
 * faces outside the region.
 */
export function pushRegion(face: Face): { faces: Face[]; edges: Edge[] } {
  const faces = new Set<Face>([face]);
  const edges = new Set<Edge>();
  for (const vertex of face.vertexSet()) {
    for (const edge of vertex.edges) {
      edges.add(edge);
      for (const other of edge.faces) faces.add(other);
    }
  }
  return { faces: [...faces], edges: [...edges] };
}
