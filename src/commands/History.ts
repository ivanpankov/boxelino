import type { ChangeSet, Entities } from '../core/Entities';
import type { Model } from '../core/Model';
import { type Command, CompoundCommand, DiffCommand } from './Command';

/**
 * Records into an open merge (see `History.beginMerge`). Only its owner holds it: while it is
 * open, the history's own `run`, `replaceLast`, `execute`, `undo` and `redo` do nothing.
 */
export interface MergeHandle {
  /** Runs `operation` as a step of the merge, like `History.record`. Null once the merge is closed. */
  record(label: string, operation: (entities: Entities) => void, path?: readonly number[]): ChangeSet[] | null;
  /**
   * Closes the merge, replacing its steps with one step under the merge's label, and returns that
   * step (or null when no step was recorded, in which case nothing is added).
   */
  commit(): Command | null;
  /** Closes the merge, undoing and dropping its steps. */
  abort(): void;
}

interface OpenMerge {
  readonly label: string;
  /** The undo stack's length when the merge opened: its steps are the ones above. */
  readonly start: number;
}

/** Undo/redo stack. Commands that change nothing are not recorded. */
export class History {
  private readonly undoStack: Command[] = [];
  private redoStack: Command[] = [];
  private merge: OpenMerge | null = null;
  /** Called whenever the stacks change, so the UI can update its buttons. */
  onChange: () => void = () => {};

  constructor(private readonly model: Model) {}

  /**
   * Where the history is now: the last command that is applied, or null at the start.
   * Equal positions mean the same edits are applied, which is how "unsaved changes" is
   * worked out. (It changes when an edit is undone and a different one made.)
   */
  get position(): object | null {
    return this.undoStack.at(-1) ?? null;
  }

  /** Forgets every step, for a new or just-opened document. An open merge is closed and its handle stops working. */
  clear(): void {
    this.undoStack.length = 0;
    this.redoStack = [];
    this.merge = null;
    this.onChange();
  }

  /** True while a merge is open: only its handle can change the model through the history. */
  get merging(): boolean {
    return this.merge !== null;
  }

  get canUndo(): boolean {
    return !this.merge && this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return !this.merge && this.redoStack.length > 0;
  }
  get undoLabel(): string | null {
    return this.undoStack.at(-1)?.label ?? null;
  }
  get redoLabel(): string | null {
    return this.redoStack.at(-1)?.label ?? null;
  }

  /**
   * Runs `operation` as one undoable step, in the container being edited or, with `path`,
   * in another one (for example the parent of a group renamed in the Outliner). Returns
   * false if it changed nothing.
   */
  run(label: string, operation: (entities: Entities) => void, path?: readonly number[]): boolean {
    return this.record(label, operation, path) !== null;
  }

  /**
   * Like `run`, but returns the step's change sets (one per container touched), or null when
   * nothing changed (or a merge is open), so a caller can report what the step created.
   */
  record(label: string, operation: (entities: Entities) => void, path?: readonly number[]): ChangeSet[] | null {
    if (this.merge) return null;
    return this.push(new DiffCommand(label, operation, path));
  }

  /**
   * Undoes the last command and runs `operation` in its place, as a single undo step
   * (typing an exact value right after an operation replaces its result rather than adding another
   * undo step on top of it). If `operation` changes nothing, the last command is left exactly as it
   * was.
   */
  replaceLast(label: string, operation: (entities: Entities) => void): boolean {
    if (this.merge) return false;
    const previous = this.undoStack.pop();
    if (!previous) return this.run(label, operation);
    this.notifyAll(previous.undo(this.model));
    const ok = this.execute(new DiffCommand(label, operation));
    if (!ok) {
      this.undoStack.push(previous);
      this.notifyAll(previous.do(this.model));
      this.onChange();
    }
    return ok;
  }

  execute(command: Command): boolean {
    if (this.merge) return false;
    return this.push(command) !== null;
  }

  /** Undoes the last step. Returns false when there is none or a merge is open. */
  undo(): boolean {
    if (this.merge) return false;
    const command = this.undoStack.pop();
    if (!command) return false;
    this.redoStack.push(command);
    this.notifyAll(command.undo(this.model));
    this.onChange();
    return true;
  }

  /** Redoes the last undone step. Returns false when there is none or a merge is open. */
  redo(): boolean {
    if (this.merge) return false;
    const command = this.redoStack.pop();
    if (!command) return false;
    this.undoStack.push(command);
    this.notifyAll(command.do(this.model));
    this.onChange();
    return true;
  }

  /**
   * Opens a merge: the steps recorded through the returned handle become one step labelled `label`
   * when it commits. Until then, only the handle can add steps; the history's own edits, undo and
   * redo do nothing. Throws if a merge is open.
   */
  beginMerge(label: string): MergeHandle {
    if (this.merge) throw new Error(`Cannot merge "${label}": "${this.merge.label}" is still open`);
    const merge: OpenMerge = { label, start: this.undoStack.length };
    this.merge = merge;
    const isOpen = () => this.merge === merge;
    const take = () => {
      this.merge = null;
      return this.undoStack.splice(merge.start);
    };
    return {
      record: (stepLabel, operation, path) =>
        isOpen() ? this.push(new DiffCommand(stepLabel, operation, path)) : null,
      commit: () => {
        if (!isOpen()) return null;
        const steps = take();
        if (!steps.length) {
          this.onChange();
          return null;
        }
        const merged = new CompoundCommand(merge.label, steps);
        this.undoStack.push(merged);
        this.onChange();
        return merged;
      },
      abort: () => {
        if (!isOpen()) return;
        for (const step of take().reverse()) this.notifyAll(step.undo(this.model));
        this.onChange();
      },
    };
  }

  /** Runs `command` and records it, unless it changed nothing. Returns its change sets, or null. */
  private push(command: Command): ChangeSet[] | null {
    const changes = command.do(this.model);
    if (changes.every((c) => c.isEmpty)) return null;
    this.undoStack.push(command);
    this.redoStack = [];
    this.notifyAll(changes);
    this.onChange();
    return changes;
  }

  private notifyAll(changes: ChangeSet[]): void {
    for (const c of changes) this.model.notify(c);
  }
}
