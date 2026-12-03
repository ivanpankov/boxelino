import { ShapeUtils, Vector2, Vector3 } from 'three';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import type { Vertex } from '../Vertex';
import { makeBasis } from '../geometry';

/** Replaces non-planar polygon faces with planar triangles and soft internal diagonals. */
export function autoFold(entities: Entities, faces: Iterable<Face>): Face[] {
  const folded: Face[] = [];
  for (const face of new Set(faces)) {
    if (!entities.faces.has(face.id) || isPlanar(face)) continue;
    const basis = makeBasis(face.normal, face.outer[0]!.position);
    const loops = face.loops();
    const points = loops.flatMap((loop) =>
      loop.map((vertex) => {
        const delta = vertex.position.clone().sub(basis.origin);
        return new Vector2(delta.dot(basis.u), delta.dot(basis.v));
      }),
    );
    const contour = points.slice(0, face.outer.length);
    const holes = face.inner.map((loop, i) => {
      const start = face.outer.length + face.inner.slice(0, i).reduce((sum, item) => sum + item.length, 0);
      return points.slice(start, start + loop.length);
    });
    const triangles = ShapeUtils.triangulateShape(contour, holes);
    if (!triangles.length) continue;

    const sourceLoops = loops.flat();
    const triangleLoops = triangles
      .map((triangle) => triangle.map((index) => sourceLoops[index]!))
      .filter((loop) => loop[0] !== loop[1] && loop[1] !== loop[2] && loop[2] !== loop[0]);
    if (!triangleLoops.length) continue;

    const boundary = new Set<number>();
    for (const loop of loops) {
      for (let i = 0; i < loop.length; i++) {
        const edge = entities.edgeBetween(loop[i]!, loop[(i + 1) % loop.length]!);
        if (edge) boundary.add(edge.id);
      }
    }
    entities.removeFace(face);
    const diagonals = new Set<number>();
    for (const loop of triangleLoops) {
      for (let i = 0; i < loop.length; i++) {
        const a = loop[i]!;
        const b = loop[(i + 1) % loop.length]!;
        const edge = entities.edgeBetween(a, b) ?? entities.addEdge(a, b);
        if (!boundary.has(edge.id)) diagonals.add(edge.id);
      }
    }
    for (const id of diagonals) {
      const edge = entities.edges.get(id);
      if (edge) entities.setEdgeFlags(edge, true, true);
    }
    for (const loop of triangleLoops) {
      const triangle = entities.addFace(...facing(loop, face.normal));
      entities.setFaceMaterials(triangle, face.frontMaterial, face.backMaterial);
      folded.push(triangle);
    }
  }
  return folded;
}

/**
 * A triangle of a folded face, with its own normal (on the side of `normal`, the folded face's)
 * and its corners counter-clockwise about it. A triangle given the folded face's normal would be
 * drawn and exported flattened onto that face's plane, which it does not lie in.
 */
function facing(loop: Vertex[], normal: Vector3): [Vertex[], Vertex[][], Vector3] {
  const [a, b, c] = loop.map((vertex) => vertex.position);
  const own = new Vector3().subVectors(b!, a!).cross(new Vector3().subVectors(c!, a!));
  if (own.lengthSq() < 1e-12) return [loop, [], normal];
  own.normalize();
  return own.dot(normal) < 0 ? [[...loop].reverse(), [], own.negate()] : [loop, [], own];
}

function isPlanar(face: Face): boolean {
  const origin = face.outer[0]!.position;
  const d = face.normal.dot(origin);
  return face.loops().every((loop) => loop.every((vertex) => Math.abs(face.normal.dot(vertex.position) - d) <= 1e-3));
}
