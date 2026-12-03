import type { History } from '../commands/History';
import type { Entities } from '../core/Entities';
import type { Model } from '../core/Model';
import { explodeInstance, makeComponent, makeUnique } from '../core/ops/component';
import { eraseEdges, eraseFaces } from '../core/ops/erase';
import { explode, makeGroup } from '../core/ops/group';
import type { EntitySet } from './EntitySet';

/**
 * Entities of one container named by id, as the selection names them. Ids that are not in the
 * container are skipped. These edits run inside `history.run`, so the menus, the Outliner and
 * the agent tools commit them the same way.
 */
export interface EntityIds {
  edges?: Iterable<number>;
  faces?: Iterable<number>;
  groups?: Iterable<number>;
  instances?: Iterable<number>;
  sections?: Iterable<number>;
}

/** A group or component instance, as the Outliner and Explode name them. */
export interface NodeRef {
  kind: 'group' | 'instance';
  id: number;
}

// A section plane named by its Outliner path: the groups and instances down to its container, then
// its own id. The Outliner and Entity Info both act through these; each is one undo step in the
// plane's container, and leaves the edit context as it is.

/** Selects a plane, moving editing into its container first. One under a lock is not selected. */
export function selectPlane(
  model: Model,
  selection: EntitySet,
  plane: { path: readonly number[]; locked: boolean },
): void {
  if (plane.locked) return;
  const { container, id } = planeAt(plane.path);
  if (model.setContext(container)) selection.set([], [], [], [], [id]);
}

export function renamePlane(history: History, path: readonly number[], name: string): void {
  const { container, id } = planeAt(path);
  history.run('Rename', (entities) => entities.updateSection(id, { name }), container);
}

export function deletePlane(history: History, path: readonly number[]): void {
  const { container, id } = planeAt(path);
  history.run('Erase', (entities) => eraseIds(entities, { sections: [id] }), container);
}

/** Shows or hides a plane's rectangle; what it cuts stays as it is. */
export function setPlaneShown(history: History, path: readonly number[], shown: boolean): void {
  const { container, id } = planeAt(path);
  history.run(shown ? 'Show' : 'Hide', (entities) => entities.updateSection(id, { hidden: !shown }), container);
}

/** Activates a plane, which makes the others of its container inactive, or deactivates it. */
export function setPlaneActive(history: History, path: readonly number[], active: boolean): void {
  const { container, id } = planeAt(path);
  const label = active ? 'Activate Section' : 'Deactivate Section';
  history.run(label, (entities) => entities.updateSection(id, { active }), container);
}

const planeAt = (path: readonly number[]) => ({ container: path.slice(0, -1), id: path[path.length - 1]! });

/** Erases section planes, groups, instances, edges (with the faces they bound) and faces. */
export function eraseIds(entities: Entities, ids: EntityIds): void {
  for (const id of ids.sections ?? []) entities.removeSection(id);
  for (const id of ids.groups ?? []) entities.removeGroup(id);
  for (const id of ids.instances ?? []) entities.removeInstance(id);
  eraseEdges(
    entities,
    [...(ids.edges ?? [])].flatMap((id) => entities.edges.get(id) ?? []),
  );
  eraseFaces(
    entities,
    [...(ids.faces ?? [])].flatMap((id) => entities.faces.get(id) ?? []),
  );
}

/** Makes a group of the given entities. Returns the new group's id, or undefined when nothing could be grouped. */
export function groupIds(entities: Entities, ids: EntityIds, name = 'Group'): number | undefined {
  return makeGroup(entities, ...geometry(entities, ids), name, [...(ids.groups ?? [])], [...(ids.instances ?? [])])?.id;
}

/** Makes a component of the given entities. Returns the new instance's id, or undefined when nothing could be used. */
export function componentIds(entities: Entities, ids: EntityIds, name = 'Component'): number | undefined {
  return makeComponent(entities, ...geometry(entities, ids), name, [...(ids.groups ?? [])], [...(ids.instances ?? [])])
    ?.id;
}

/** Explodes groups and instances into `entities`, the container that holds them. */
export function explodeIds(entities: Entities, nodes: Iterable<NodeRef>): void {
  for (const { kind, id } of nodes) {
    if (kind === 'instance') explodeInstance(entities, id);
    else {
      const group = entities.groups.get(id);
      if (group) explode(entities, group);
    }
  }
}

/**
 * Gives each instance its own copy of its component. Returns the ids of the new definitions;
 * an instance that already has its definition to itself is left alone.
 */
export function makeUniqueIds(root: Entities, entities: Entities, instanceIds: Iterable<number>): number[] {
  return [...instanceIds].flatMap((id) => makeUnique(root, entities, id) ?? []);
}

function geometry(entities: Entities, ids: EntityIds) {
  return [
    [...(ids.edges ?? [])].flatMap((id) => entities.edges.get(id) ?? []),
    [...(ids.faces ?? [])].flatMap((id) => entities.faces.get(id) ?? []),
  ] as const;
}
