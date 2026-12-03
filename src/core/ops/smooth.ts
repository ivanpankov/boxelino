import { Vector3 } from 'three';
import type { Face } from '../Face';
import type { Vertex } from '../Vertex';

/** True when any edge of the face is soft, so its shading may be smoothed. */
export function hasSoftEdge(face: Face): boolean {
  for (const loop of face.loops()) {
    for (const v of loop) for (const e of v.edges) if (e.soft && e.faces.has(face)) return true;
  }
  return false;
}

/**
 * The shading normal of `face` at `vertex`: the average of the normals of the faces around the vertex
 * that are joined to `face` across soft edges, each turned to agree with `face`. With no soft edge at
 * the vertex it is the face's own normal.
 */
export function smoothNormal(face: Face, vertex: Vertex): Vector3 {
  const group = new Set<Face>([face]);
  const stack: Face[] = [face];
  while (stack.length) {
    const g = stack.pop()!;
    for (const e of vertex.edges) {
      if (!e.soft || !e.faces.has(g)) continue;
      for (const h of e.faces) {
        if (group.has(h)) continue;
        group.add(h);
        stack.push(h);
      }
    }
  }
  if (group.size === 1) return face.normal.clone();
  const sum = new Vector3();
  for (const g of group) sum.addScaledVector(g.normal, g.normal.dot(face.normal) < 0 ? -1 : 1);
  return sum.lengthSq() > 1e-12 ? sum.normalize() : face.normal.clone();
}
