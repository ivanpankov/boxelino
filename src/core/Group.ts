import { Matrix4 } from 'three';
import type { Entities } from './Entities';
import type { Material } from './Material';

/**
 * A group: a container owned by one place in the model. Its geometry lives in its own
 * `Entities`, so it does not stick to anything outside, and `transform` places it in its
 * parent's space.
 */
export interface Group {
  readonly id: number;
  readonly entities: Entities;
  transform: Matrix4;
  name: string;
  /** A tag id from the registry. */
  tag?: number;
  /** A material id: shown on faces inside that have none of their own. */
  material?: string;
  hidden: boolean;
  locked: boolean;
}

/** A placed copy of a component definition. Every instance of a definition shows the same geometry. */
export interface ComponentInstance {
  readonly id: number;
  /** The definition's id in the registry. */
  definition: number;
  transform: Matrix4;
  name: string;
  tag?: number;
  material?: string;
  hidden: boolean;
  locked: boolean;
}

/** Shared geometry. Editing it changes every instance. */
export interface ComponentDefinition {
  readonly id: number;
  name: string;
  readonly entities: Entities;
}

export interface Tag {
  id: number;
  name: string;
  visible: boolean;
}

/** What every container of one model shares: component definitions and tags. */
export class Registry {
  /** The model's root container, when it has one. Lets an operation reach every container. */
  root: Entities | null = null;
  /**
   * While a command runs: the states recorded before each container it touched changed.
   * Containers other than the one the command runs in join when they are first changed, so
   * one command can edit several containers and still undo as one step.
   */
  session: Map<Entities, import('./Entities').EntityStateSet> | null = null;
  readonly definitions = new Map<number, ComponentDefinition>();
  readonly tags = new Map<number, Tag>();
  readonly materials = new Map<string, Material>();
  /** Counter for generated material ids (`m1`, `m2`…). */
  nextMaterial = 1;
  nextId = 1;
  /** Saved views, in tab order. Changed only through `Entities.setScenes`, so it undoes. */
  scenes: import('./Scene').Scene[] = [];
}

export const IDENTITY = (): Matrix4 => new Matrix4();

export function matrixToArray(m: Matrix4): number[] {
  return m.toArray();
}

export function matrixFromArray(a: readonly number[]): Matrix4 {
  return new Matrix4().fromArray(a as number[]);
}

/** True when a group or instance is not shown: hidden itself, or on a hidden tag. */
export function isNodeHidden(registry: Registry, item: { hidden: boolean; tag?: number }): boolean {
  return item.hidden || (item.tag !== undefined && registry.tags.get(item.tag)?.visible === false);
}

/** True when a group or instance can be picked or selected: shown and not locked. */
export function isNodePickable(registry: Registry, item: { hidden: boolean; locked: boolean; tag?: number }): boolean {
  return !isNodeHidden(registry, item) && !item.locked;
}
