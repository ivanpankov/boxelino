import { Matrix4 } from 'three';
import type { Edge } from '../Edge';
import { Entities } from '../Entities';
import type { Face } from '../Face';
import type { ComponentInstance, Group } from '../Group';
import { restore, snapshot } from '../serialize';
import { copyGeometry } from './copy';
import { insertGeometry } from './insertGeometry';

/**
 * Gives a rebuilt group or instance the per-placement properties of the one it replaces:
 * its tag, material, and hidden and locked states. Everything that recreates a group or
 * instance (Make Group, Explode, copies) goes through here so none of them is dropped.
 */
export function copyNodeProps(to: Group | ComponentInstance, from: Group | ComponentInstance): void {
  to.tag = from.tag;
  to.material = from.material;
  to.hidden = from.hidden;
  to.locked = from.locked;
}

/**
 * Moves the given edges and faces (and the edges of those faces) out of `entities` into
 * `target`. An edge that an unselected face still uses is copied instead, so both sides
 * keep it. Returns false when there was nothing to move.
 */
export function moveInto(
  entities: Entities,
  target: Entities,
  edges: Iterable<Edge>,
  faces: Iterable<Face>,
  groups: Iterable<number> = [],
  instances: Iterable<number> = [],
): boolean {
  // Selected groups and instances move over as they are, keeping their transforms.
  let movedNodes = false;
  for (const id of groups) {
    const group = entities.groups.get(id);
    if (!group) continue;
    const moved = target.addGroup(group.transform, group.name, group.entities);
    copyNodeProps(moved, group);
    entities.removeGroup(id);
    movedNodes = true;
  }
  for (const id of instances) {
    const instance = entities.instances.get(id);
    if (!instance) continue;
    const moved = target.addInstance(instance.definition, instance.transform, instance.name);
    copyNodeProps(moved, instance);
    entities.removeInstance(id);
    movedNodes = true;
  }

  const selectedFaces = [...faces].filter((f) => entities.faces.get(f.id) === f);
  const selectedEdges = new Set([...edges].filter((e) => entities.edges.get(e.id) === e));
  for (const face of selectedFaces) {
    for (const loop of face.loops()) {
      for (let i = 0; i < loop.length; i++) {
        const edge = entities.edgeBetween(loop[i]!, loop[(i + 1) % loop.length]!);
        if (edge) selectedEdges.add(edge);
      }
    }
  }
  if (!selectedEdges.size && !selectedFaces.length) return movedNodes;

  insertGeometry(target, copyGeometry(entities, selectedEdges, selectedFaces, new Matrix4()));

  for (const face of selectedFaces) entities.removeFace(face);
  const vertices = new Set<Edge['start']>();
  const curves = new Set<string>();
  for (const edge of selectedEdges) {
    // Faces still on the edge are unselected ones: it stays, and the group got a copy.
    if (edge.faces.size > 0) continue;
    vertices.add(edge.start);
    vertices.add(edge.end);
    if (edge.curveId) curves.add(edge.curveId);
    entities.removeEdge(edge);
  }
  for (const vertex of vertices)
    if (vertex.edges.size === 0 && entities.vertices.get(vertex.id) === vertex) entities.removeVertex(vertex);
  for (const id of curves) {
    if (![...entities.edges.values()].some((e) => e.curveId === id)) entities.removeCurve(id);
  }
  return true;
}

/**
 * Makes a group from the selection. The group's geometry no longer sticks to anything outside it, so
 * a line drawn across it leaves its faces whole.
 */
export function makeGroup(
  entities: Entities,
  edges: Iterable<Edge>,
  faces: Iterable<Face>,
  name = 'Group',
  groups: Iterable<number> = [],
  instances: Iterable<number> = [],
): Group | null {
  const group = entities.addGroup(new Matrix4(), name);
  if (!moveInto(entities, group.entities, edges, faces, groups, instances)) {
    entities.removeGroup(group.id);
    return null;
  }
  return group;
}

/**
 * Dissolves a group: its contents go back into `entities` with the group's transform,
 * through `insertGeometry`, so they stick to what is there again. Nested groups and
 * instances move up one level with their transforms combined.
 */
export function explode(entities: Entities, group: Group): void {
  if (entities.groups.get(group.id) !== group) return;
  releaseContents(entities, group.entities, group.transform);
  entities.removeGroup(group.id);
}

/**
 * Puts everything in `source` into `entities`, placed by `matrix`. With `sourceStays` (a
 * component's definition, which lives on) each group inside is released with a copy of its
 * contents; otherwise `source` is going away, and its groups take their contents with them.
 */
export function releaseContents(entities: Entities, source: Entities, matrix: Matrix4, sourceStays = false): void {
  insertGeometry(
    entities,
    copyGeometry(entities, source.edges.values(), source.faces.values(), matrix, source.vertices.values()),
  );
  for (const guide of source.guides.values()) {
    if (guide.kind === 'line') {
      const origin = guide.origin.clone().applyMatrix4(matrix);
      const dir = guide.dir.clone().transformDirection(matrix);
      entities.addGuideLine(origin, dir);
    } else {
      entities.addGuidePoint(guide.position.clone().applyMatrix4(matrix), guide.from?.clone().applyMatrix4(matrix));
    }
  }
  for (const child of source.groups.values()) {
    const contents = sourceStays ? copyContents(child.entities) : child.entities;
    const placed = entities.addGroup(matrix.clone().multiply(child.transform), child.name, contents);
    copyNodeProps(placed, child);
  }
  for (const child of source.instances.values()) {
    const placed = entities.addInstance(child.definition, matrix.clone().multiply(child.transform), child.name);
    copyNodeProps(placed, child);
  }
}

/** A container with everything `source` holds, groups inside it included, sharing none of it. */
function copyContents(source: Entities): Entities {
  const copy = new Entities(source.registry);
  restore(copy, snapshot(source));
  return copy;
}
