import { Matrix4 } from 'three';
import { type ChangeSet, Entities } from './Entities';
import { Registry } from './Group';
import { DEFAULT_MATERIALS } from './Material';

/**
 * The document: the root geometry container, the registry of component definitions and
 * tags, the edit context, and change notification.
 */
export class Model {
  readonly registry = new Registry();
  readonly root = new Entities(this.registry);
  private readonly listeners = new Set<(changes: ChangeSet) => void>();

  constructor() {
    this.registry.root = this.root;
    for (const m of DEFAULT_MATERIALS) {
      const id = `m${this.registry.nextMaterial++}`;
      this.registry.materials.set(id, { id, ...m });
    }
  }

  /**
   * Replaces this document with `other`, which is left empty: its root's contents, component
   * definitions, tags, materials and scenes move here without being copied or rebuilt (opening a
   * file). The edit context returns to the root, and the root is marked as wholly replaced: call
   * `notify(root.takeChanges())` afterwards. Not an undo step.
   */
  adopt(other: Model): void {
    this.setContext([]);
    const registry = this.registry;
    const from = other.registry;
    registry.definitions.clear();
    for (const [id, d] of from.definitions) registry.definitions.set(id, d);
    registry.tags.clear();
    for (const [id, t] of from.tags) registry.tags.set(id, t);
    registry.materials.clear();
    for (const [id, m] of from.materials) registry.materials.set(id, m);
    registry.nextMaterial = from.nextMaterial;
    registry.nextId = from.nextId;
    registry.scenes = from.scenes;
    from.definitions.clear();
    from.tags.clear();
    from.materials.clear();
    from.scenes = [];
    this.root.adopt(other.root);
    // Nested containers were built against the other registry.
    const repoint = (entities: Entities): void => {
      entities.registry = registry;
      for (const g of entities.groups.values()) repoint(g.entities);
    };
    for (const g of this.root.groups.values()) repoint(g.entities);
    for (const d of registry.definitions.values()) repoint(d.entities);
  }

  /**
   * Continues building the spatial index of every container (root, groups, component
   * definitions) until `deadline`, a `performance.now()` time. True when all are complete. For
   * idle time after a file opens: see `Entities.indexSome`.
   */
  indexSome(deadline: number): boolean {
    const visit = (entities: Entities): boolean => {
      if (!entities.indexSome(deadline)) return false;
      for (const g of entities.groups.values()) if (!visit(g.entities)) return false;
      return true;
    };
    if (!visit(this.root)) return false;
    for (const d of this.registry.definitions.values()) if (!visit(d.entities)) return false;
    return true;
  }

  private readonly contextListeners = new Set<() => void>();
  private context: number[] = [];
  private spaceCache: { key: string; matrix: Matrix4; inverse: Matrix4 } | null = null;

  /** Returns an unsubscribe function. */
  onChange(listener: (changes: ChangeSet) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify(changes: ChangeSet): void {
    if (changes.isEmpty) return;
    for (const l of this.listeners) l(changes);
  }

  // ----------------------------------------------------------- edit context

  /**
   * The group or instance ids from the root down to the container being edited. Each id
   * is in its parent container's id space. Empty means the root.
   */
  get activeContext(): readonly number[] {
    return this.context;
  }

  /** The container tools draw into and pick from. */
  get activeEntities(): Entities {
    return this.resolve(this.context) ?? this.root;
  }

  /** Where the active container sits in world space: the product of the transforms on the path. */
  get activeTransform(): Matrix4 {
    return this.transformOf(this.context) ?? new Matrix4();
  }

  /**
   * The edit context's place in the world: `matrix` takes container-local points to world
   * space, `inverse` goes back. Cached, and refreshed when the context or any transform
   * on the path changes.
   */
  get space(): { matrix: Matrix4; inverse: Matrix4 } {
    const key = this.spaceKey();
    if (this.spaceCache?.key !== key) {
      const matrix = this.activeTransform;
      this.spaceCache = { key, matrix, inverse: matrix.clone().invert() };
    }
    return this.spaceCache;
  }

  /** The container at the end of `path`, or null when part of the path no longer exists. */
  resolve(path: readonly number[]): Entities | null {
    let container: Entities = this.root;
    for (const id of path) {
      const next = this.child(container, id);
      if (!next) return null;
      container = next.entities;
    }
    return container;
  }

  /** The product of the transforms along `path` (world from local), or null when the path is broken. */
  transformOf(path: readonly number[]): Matrix4 | null {
    let container: Entities = this.root;
    const matrix = new Matrix4();
    for (const id of path) {
      const next = this.child(container, id);
      if (!next) return null;
      matrix.multiply(next.transform);
      container = next.entities;
    }
    return matrix;
  }

  /** Enters the container at `path`. Returns false, changing nothing, when the path does not exist. */
  setContext(path: readonly number[]): boolean {
    if (!this.resolve(path)) return false;
    if (path.length === this.context.length && path.every((id, i) => id === this.context[i])) return true;
    this.context = [...path];
    for (const l of this.contextListeners) l();
    return true;
  }

  /** Enters a group or instance of the active container. */
  enter(id: number): boolean {
    return this.setContext([...this.context, id]);
  }

  /** Leaves one level. Does nothing at the root. */
  leave(): void {
    if (this.context.length) this.setContext(this.context.slice(0, -1));
  }

  onContextChange(listener: () => void): () => void {
    this.contextListeners.add(listener);
    return () => this.contextListeners.delete(listener);
  }

  /** Changes whenever the path or a transform on it does: the path plus each container's revision. */
  private spaceKey(): string {
    if (!this.context.length) return '';
    let container: Entities = this.root;
    let key = `${container.revision}`;
    for (const id of this.context) {
      const next = this.child(container, id);
      if (!next) return `${key}!`;
      container = next.entities;
      key += `/${id}:${next.transform.elements.join(',')}`;
    }
    return key;
  }

  private child(container: Entities, id: number): { entities: Entities; transform: Matrix4 } | null {
    const group = container.groups.get(id);
    if (group) return { entities: group.entities, transform: group.transform };
    const instance = container.instances.get(id);
    const definition = instance && this.registry.definitions.get(instance.definition);
    return instance && definition ? { entities: definition.entities, transform: instance.transform } : null;
  }
}
