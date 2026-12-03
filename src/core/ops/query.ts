import { Box3, Matrix4, Vector3 } from 'three';
import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import type { Vertex } from '../Vertex';
import { isNodePickable } from '../Group';

/**
 * All geometry reachable from the seeds through shared vertices, plus the faces on those edges.
 * A face joins all its corners: no edge runs from its outline to its holes, yet what hangs on a
 * hole, such as a tube's inner walls, belongs to the same solid.
 */
export function connectedGeometry(
  seedEdges: Iterable<Edge>,
  seedFaces: Iterable<Face>,
): { edges: Set<Edge>; faces: Set<Face> } {
  const edges = new Set<Edge>();
  const faces = new Set<Face>();
  const seenVertices = new Set<Vertex>();
  const stack: Vertex[] = [];
  const visit = (v: Vertex) => {
    if (!seenVertices.has(v)) {
      seenVertices.add(v);
      stack.push(v);
    }
  };
  for (const e of seedEdges) {
    visit(e.start);
    visit(e.end);
  }
  const reach = (f: Face) => {
    if (faces.has(f)) return;
    faces.add(f);
    for (const loop of f.loops()) for (const v of loop) visit(v);
  };
  for (const f of seedFaces) reach(f);

  while (stack.length) {
    const v = stack.pop()!;
    for (const e of v.edges) {
      edges.add(e);
      for (const f of e.faces) reach(f);
      visit(e.other(v));
    }
  }
  return { edges, faces };
}

/** Every edge of a circle, arc or polygon, so it can be selected or erased as one. */
export function curveEdges(entities: Entities, curveId: string): Edge[] {
  const out: Edge[] = [];
  for (const e of entities.edges.values()) if (e.curveId === curveId) out.push(e);
  return out;
}

/** Bounding box of all geometry, or null when empty. */
export function verticesOf(edges: Iterable<Edge>, faces: Iterable<Face>): Set<Vertex> {
  const out = new Set<Vertex>();
  for (const e of edges) {
    out.add(e.start);
    out.add(e.end);
  }
  for (const f of faces) for (const v of f.vertexSet()) out.add(v);
  return out;
}

/** One face seen from the root: where its container sits in the world, and the material passed down to it. */
export interface FaceVisit {
  face: Face;
  /** Takes the face's coordinates to world space. */
  matrix: Matrix4;
  /** The material of the nearest painted group or instance above the face, if any. */
  inherited: string | undefined;
}

/**
 * Visits every visible face of the model with its world transform and inherited material,
 * walking groups and instances (hidden ones and ones with a hidden tag are skipped). It
 * reads the model, not the render buffers, so export can use it.
 */
export function walkFaces(root: Entities, visit: (v: FaceVisit) => void): void {
  walkFacesIn(root, new Matrix4(), undefined, visit);
}

/**
 * Like `walkFaces`, from any container: `matrix` is where it sits in the world and
 * `inherited` the material passed down to it. Export of a selection starts here.
 */
export function walkFacesIn(
  start: Entities,
  startMatrix: Matrix4,
  startInherited: string | undefined,
  visit: (v: FaceVisit) => void,
): void {
  const registry = start.registry;
  const walk = (entities: Entities, matrix: Matrix4, inherited: string | undefined, depth: number) => {
    for (const face of entities.faces.values()) visit({ face, matrix, inherited });
    if (depth >= 32) return;
    const hidden = (item: { hidden: boolean; tag?: number }) =>
      item.hidden || (item.tag !== undefined && registry.tags.get(item.tag)?.visible === false);
    for (const group of entities.groups.values()) {
      if (!hidden(group))
        walk(group.entities, matrix.clone().multiply(group.transform), group.material ?? inherited, depth + 1);
    }
    for (const instance of entities.instances.values()) {
      const definition = registry.definitions.get(instance.definition);
      if (definition && !hidden(instance)) {
        walk(
          definition.entities,
          matrix.clone().multiply(instance.transform),
          instance.material ?? inherited,
          depth + 1,
        );
      }
    }
  };
  walk(start, startMatrix, startInherited, 0);
}

/** Area of a face in mm²: its outline minus its holes. */
export function faceArea(face: Face): number {
  const loopArea = (loop: readonly Vertex[]): number => {
    const sum = new Vector3();
    for (let i = 0; i < loop.length; i++) {
      sum.add(new Vector3().crossVectors(loop[i]!.position, loop[(i + 1) % loop.length]!.position));
    }
    return Math.abs(sum.dot(face.normal)) / 2;
  };
  return loopArea(face.outer) - face.inner.reduce((total, loop) => total + loopArea(loop), 0);
}

export function boundsOfSelection(edges: Iterable<Edge>, faces: Iterable<Face>): Box3 | null {
  const vertices = verticesOf(edges, faces);
  if (vertices.size === 0) return null;
  const box = new Box3();
  for (const v of vertices) box.expandByPoint(v.position);
  return box;
}

/**
 * Bounds of a container and everything nested in it, in the container's own space. Null
 * when it is empty.
 */
export function containerBounds(entities: Entities, depth = 0): Box3 | null {
  const box = boundsOf(entities) ?? new Box3();
  if (depth < 32) {
    const place = (inner: Entities, transform: Matrix4) => {
      const child = containerBounds(inner, depth + 1);
      if (child) box.union(child.applyMatrix4(transform));
    };
    for (const group of entities.groups.values()) place(group.entities, group.transform);
    for (const instance of entities.instances.values()) {
      const definition = entities.registry.definitions.get(instance.definition);
      if (definition) place(definition.entities, instance.transform);
    }
  }
  return box.isEmpty() ? null : box;
}

export function boundsOf(entities: Entities): Box3 | null {
  if (entities.vertices.size === 0) return null;
  const box = new Box3();
  for (const v of entities.vertices.values()) box.expandByPoint(v.position);
  return box;
}

/**
 * What Select All selects in a container: every visible edge, every face, and
 * the groups and instances that can be picked (not hidden, not on a hidden tag, not locked).
 */
export function selectAllIds(entities: Entities): {
  edges: number[];
  faces: number[];
  groups: number[];
  instances: number[];
} {
  const registry = entities.registry;
  return {
    edges: [...entities.edges.values()].filter((e) => e.visible).map((e) => e.id),
    faces: [...entities.faces.keys()],
    groups: [...entities.groups.values()].filter((g) => isNodePickable(registry, g)).map((g) => g.id),
    instances: [...entities.instances.values()].filter((i) => isNodePickable(registry, i)).map((i) => i.id),
  };
}
