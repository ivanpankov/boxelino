import type { ChangeSet, Entities, EntityDiff } from '../core/Entities';
import type { Model } from '../core/Model';
import { type EntitiesSnapshot, restore, snapshot } from '../core/serialize';

/**
 * One undoable step. A step can change several containers, for example when a material is removed
 * from faces in every group, so `do` and `undo` return one change set per container touched.
 */
export interface Command {
  readonly label: string;
  do(model: Model): ChangeSet[];
  undo(model: Model): ChangeSet[];
}

/**
 * Runs an operation on the root entities and undoes it by restoring a snapshot taken
 * before it. This is retained for robustness and compatibility while the diff-based undo is being
 * phased in.
 */
export class SnapshotCommand implements Command {
  private before: EntitiesSnapshot | null = null;
  private after: EntitiesSnapshot | null = null;

  constructor(
    readonly label: string,
    private readonly operation: (entities: Entities) => void,
  ) {}

  do(model: Model): ChangeSet[] {
    const root = model.root;
    if (this.after) {
      restore(root, this.after); // redo
      return [root.takeChanges()];
    }
    const before = snapshot(root);
    const revision = root.revision;
    try {
      this.operation(root);
    } catch (error) {
      restore(root, before);
      root.takeChanges();
      throw error;
    }
    const changes = root.takeChanges();
    if (root.revision !== revision) {
      this.before = before;
      this.after = snapshot(root);
    }
    return [changes];
  }

  undo(model: Model): ChangeSet[] {
    restore(model.root, this.before!);
    return [model.root.takeChanges()];
  }
}

/**
 * Stores plain-data before/after state only for entities touched by the operation, in
 * every container the operation touched. It runs in one container (the one being edited,
 * or `path`) and remembers the containers themselves, so undo works after the edit
 * context has changed.
 */
export class DiffCommand implements Command {
  private diffs: Map<Entities, EntityDiff> | null = null;
  private readonly explicitPath: number[] | null;

  /** `path` names the container to run in (default: the one being edited). */
  constructor(
    readonly label: string,
    private readonly operation: (entities: Entities) => void,
    path?: readonly number[],
  ) {
    this.explicitPath = path ? [...path] : null;
  }

  do(model: Model): ChangeSet[] {
    if (this.diffs) return [...this.diffs].map(([entities, diff]) => entities.applyEntityStates(diff.after));

    const path = this.explicitPath ?? [...model.activeContext];
    const primary = model.resolve(path);
    if (!primary) throw new Error(`Cannot run command "${this.label}": its container does not exist`);
    primary.takeChanges();
    const registry = model.registry;
    const session = new Map();
    registry.session = session;
    try {
      this.operation(primary);
    } catch (error) {
      registry.session = null;
      for (const [entities, before] of session) entities.applyEntityStates(before);
      for (const entities of session.keys()) entities.takeChanges();
      throw error;
    }
    registry.session = null;
    const diffs = new Map<Entities, EntityDiff>();
    for (const [entities, before] of session) diffs.set(entities, entities.finishTracking(before));
    this.diffs = diffs;
    const touched = new Set<Entities>([primary, ...diffs.keys()]);
    return [...touched].map((entities) => entities.takeChanges());
  }

  undo(model: Model): ChangeSet[] {
    void model;
    if (!this.diffs) throw new Error(`Cannot undo command "${this.label}" before it has run`);
    return [...this.diffs].map(([entities, diff]) => entities.applyEntityStates(diff.before));
  }
}

/**
 * Several commands undone and redone as one step, for example every edit of one assistant turn. The
 * commands have already run when they are merged, so `do` is only ever a redo: it replays them in
 * order. `undo` undoes them in reverse.
 */
export class CompoundCommand implements Command {
  constructor(
    readonly label: string,
    readonly commands: readonly Command[],
  ) {}

  do(model: Model): ChangeSet[] {
    return this.commands.flatMap((command) => command.do(model));
  }

  undo(model: Model): ChangeSet[] {
    return [...this.commands].reverse().flatMap((command) => command.undo(model));
  }
}
