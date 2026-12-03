import { Matrix4 } from 'three';
import type { Entities } from '../Entities';
import type { ComponentInstance, Group } from '../Group';
import { copyNodeProps } from './group';

/** Why a group or instance cannot be moved to a container. */
export type MoveRefusal =
  /** The item or the target is not there. */
  | 'missing'
  /** The target is the item itself or something inside it. */
  | 'inside'
  /** The item is already in the target. */
  | 'same'
  /** The move would take something into or out of a component's contents, which every copy shares. */
  | 'component'
  /** The item is locked, or a group it is in or would go into is. */
  | 'locked';

export interface MoveResult {
  /** The moved node's new path. It has a new id: ids are counted per container. */
  path: number[];
  /** The paths of the groups removed because the move left them empty, innermost first. */
  removed: number[][];
}

/**
 * Whether the group or instance at path `from` may move into the container at path `to`
 * (paths are group and instance ids from `root`; [] is the root). Null when it may.
 */
export function checkMove(root: Entities, from: readonly number[], to: readonly number[]): MoveRefusal | null {
  const plan = planMove(root, from, to);
  return typeof plan === 'string' ? plan : null;
}

/**
 * Moves a group or instance to another container, keeping its place in the world, its contents
 * and its properties. A group the move leaves with nothing in it is removed, then each group above it
 * that is left empty in turn. Runs inside one history step. Returns null, changing nothing, when
 * `checkMove` refuses.
 */
export function moveNode(root: Entities, from: readonly number[], to: readonly number[]): MoveResult | null {
  const plan = planMove(root, from, to);
  if (typeof plan === 'string') return null;
  const { node, isGroup, source, target, sourceMatrix, targetMatrix } = plan;
  // The new transform takes the node to the same world place: target⁻¹ × source × own.
  const transform = targetMatrix.clone().invert().multiply(sourceMatrix).multiply(node.transform);
  const moved = isGroup
    ? target.addGroup(transform, node.name, (node as Group).entities)
    : target.addInstance((node as ComponentInstance).definition, transform, node.name);
  copyNodeProps(moved, node);
  if (isGroup) source.removeGroup(node.id);
  else source.removeInstance(node.id);
  return { path: [...to, moved.id], removed: removeEmptied(root, from.slice(0, -1), to) };
}

interface Plan {
  node: Group | ComponentInstance;
  isGroup: boolean;
  source: Entities;
  target: Entities;
  /** World from the source and target containers. */
  sourceMatrix: Matrix4;
  targetMatrix: Matrix4;
}

function planMove(root: Entities, from: readonly number[], to: readonly number[]): Plan | MoveRefusal {
  if (!from.length) return 'missing';
  if (from.length <= to.length && from.every((id, i) => to[i] === id)) return 'inside';
  const source = walk(root, from.slice(0, -1));
  const target = walk(root, to);
  if (!source || !target) return 'missing';
  const id = from[from.length - 1]!;
  const group = source.entities.groups.get(id);
  const node = group ?? source.entities.instances.get(id);
  if (!node) return 'missing';
  if (source.inComponent || target.inComponent) return 'component';
  if (node.locked || source.locked || target.locked) return 'locked';
  if (source.entities === target.entities) return 'same';
  return {
    node,
    isGroup: group !== undefined,
    source: source.entities,
    target: target.entities,
    sourceMatrix: source.matrix,
    targetMatrix: target.matrix,
  };
}

/** The container at the end of `path`, where it is, and what lies on the way to it. */
function walk(root: Entities, path: readonly number[]) {
  let entities = root;
  const matrix = new Matrix4();
  let inComponent = false;
  let locked = false;
  for (const id of path) {
    const group = entities.groups.get(id);
    const instance = group ? undefined : entities.instances.get(id);
    const node = group ?? instance;
    const next = group?.entities ?? (instance && entities.registry.definitions.get(instance.definition)?.entities);
    if (!node || !next) return null;
    inComponent ||= instance !== undefined;
    locked ||= node.locked;
    matrix.multiply(node.transform);
    entities = next;
  }
  return { entities, matrix, inComponent, locked };
}

/** Removes the emptied groups from `path` upwards, never one that is or holds the target. */
function removeEmptied(root: Entities, path: readonly number[], target: readonly number[]): number[][] {
  const removed: number[][] = [];
  for (let depth = path.length; depth > 0; depth--) {
    const at = path.slice(0, depth);
    if (at.every((id, i) => target[i] === id)) break;
    const parent = walk(root, at.slice(0, -1))!.entities;
    const group = parent.groups.get(at[depth - 1]!)!;
    if (!isEmpty(group.entities)) break;
    parent.removeGroup(group.id);
    removed.push(at);
  }
  return removed;
}

function isEmpty(e: Entities): boolean {
  return [e.edges, e.faces, e.groups, e.instances, e.guides, e.dimensions, e.notes, e.sections].every(
    (items) => items.size === 0,
  );
}
