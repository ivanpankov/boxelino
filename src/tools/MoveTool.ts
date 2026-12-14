import { Matrix4, Vector3 } from 'three';
import { parseArray, parseLengthList } from '../units/parse';
import type { ToolAction, ToolPointerEvent } from '../input/types';
import type { InferenceContext } from '../render/InferenceEngine';
import type { PickFilter } from '../render/Picker';
import { MOVE_CURSOR } from './moveCursor';
import type { Tool, ToolContext } from './Tool';
import { NO_SNAP_HINT } from './hints';
import { LiveTransform, applyTransform, sourceFromPointer, type TransformSource } from './transformUtils';

const ALL: PickFilter = { vertices: true, edges: true, faces: true, nodes: true, sections: true };

interface LastMove {
  source: TransformSource;
  offset: Vector3;
  copy: boolean;
}

/** Moves selected vertices, or the entity under the cursor; Ctrl copies and arrays are one undo step. */
export class MoveTool implements Tool {
  readonly id = 'move';
  readonly touchToggles = ['copy', 'axisLocks', 'parallelLock', 'lockInference', 'noSnap'] as const;
  readonly label = 'Move';
  readonly shortcut = 'm';
  readonly cursor = MOVE_CURSOR;
  /** The pointer's four arrows (moveCursor.ts) in one colour, with a thinner line so they stay open. */
  readonly icon =
    '<path stroke-width="1.3" d="M12 2l4 3.6h-2.4v1.8h-3.2V5.6H8zM22 12l-3.6 4v-2.4h-1.8v-3.2h1.8V8z' +
    'M12 22l-4-3.6h2.4v-1.8h3.2v1.8H16zM2 12l3.6-4v2.4h1.8v3.2H5.6V16z"/>';
  readonly pickFilter = ALL;

  private ctx: ToolContext | null = null;
  private source: TransformSource | null = null;
  private base: Vector3 | null = null;
  private currentOffset = new Vector3();
  private lastDirection = new Vector3();
  private pressedAtBase = false;
  private copyOverride: boolean | null = null;
  private lastMove: LastMove | null = null;
  private readonly live: LiveTransform;

  /** `previewFaceLimit`: faces above which the preview is an outline. */
  constructor(previewFaceLimit?: number) {
    this.live = new LiveTransform(previewFaceLimit);
  }

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
  }

  deactivate(): void {
    this.cancel();
    this.ctx = null;
  }

  inferenceContext(): InferenceContext {
    return { start: this.base };
  }

  onPointerDown(e: ToolPointerEvent): void {
    if (!this.ctx) return;
    const point = e.inference?.point ?? e.pick?.point;
    if (!this.base) {
      const source = sourceFromPointer(this.ctx.selection, this.ctx.model.activeEntities, e.pick);
      if (!source || !point) return;
      this.lastMove = null;
      this.source = source;
      this.base = point.clone();
      this.currentOffset.set(0, 0, 0);
      this.lastDirection.set(0, 0, 0);
      this.pressedAtBase = true;
      this.ctx.inference.clearLocks();
      return;
    }
    if (!point) return;
    this.preview(point, e);
    this.commit(this.currentOffset, this.copyFor(e));
  }

  onPointerMove(e: ToolPointerEvent): void {
    if (!this.base || !this.ctx) return;
    const point = e.inference?.point ?? e.pick?.point;
    if (point) this.preview(point, e);
  }

  onPointerUp(e: ToolPointerEvent): void {
    if (!this.pressedAtBase) return;
    this.pressedAtBase = false;
    if (e.dragged && this.currentOffset.lengthSq() > 0) this.commit(this.currentOffset, this.copyFor(e));
  }

  onAction(action: ToolAction): boolean {
    if (!this.ctx) return false;
    if (action.type === 'lockAxis' && this.base) {
      this.ctx.inference.lockAxis(action.axis, this.base);
      return true;
    }
    if (action.type === 'toggleCopy') {
      // Back off leaves it to the held key again.
      this.copyOverride = this.copyOverride ? null : true;
      return true;
    }
    if (action.type === 'finish') {
      this.resetOperation();
      return true;
    }
    return false;
  }

  onVcbInput(text: string): boolean {
    const ctx = this.ctx;
    if (!ctx) return false;
    const array = parseArray(text);
    if (array) {
      if (!this.lastMove?.copy || array.count < 1 || ctx.history.undoLabel !== 'Move') return false;
      const last = this.lastMove;
      return ctx.history.replaceLast('Move', (entities) =>
        this.apply(entities, last.source, last.offset, true, array.count, array.divide),
      );
    }

    const values = parseLengthList(text, ctx.units.unit);
    if (!values || (values.length !== 1 && values.length !== 3)) return false;
    if (!this.base) {
      const last = this.lastMove;
      if (!last || ctx.history.undoLabel !== 'Move') return false;
      const offset =
        values.length === 3
          ? new Vector3(values[0]!, values[1]!, values[2]!)
          : this.directionForTyped(values[0]!, last.offset);
      if (!offset) return false;
      const ok = ctx.history.replaceLast('Move', (entities) => this.apply(entities, last.source, offset, last.copy));
      if (ok) this.lastMove = { ...last, offset: offset.clone() };
      return ok;
    }

    const offset =
      values.length === 3
        ? new Vector3(values[0]!, values[1]!, values[2]!)
        : this.directionForTyped(values[0]!, this.currentOffset);
    if (!offset) return false;
    return this.commit(offset, this.copyOverride ?? false);
  }

  cancel(): void {
    this.resetOperation();
    this.lastMove = null;
  }

  statusText(): string {
    const on = this.copyOverride ? 'Copy on (tap Ctrl to turn it off). ' : '';
    if (!this.base)
      return `${on}Click a point on the selection, then click the destination. Ctrl copies; arrows lock the direction. Type x,y,z or a distance. ${NO_SNAP_HINT}`;
    return `${on}Click the destination, or type an offset or distance. Ctrl copies; type 5x or /5 after a copy for an array. ${NO_SNAP_HINT} Esc cancels.`;
  }

  vcbLabel(): string {
    return 'Distance';
  }

  vcbValue(): string {
    return this.ctx && this.base && this.currentOffset.lengthSq()
      ? this.ctx.units.format(this.currentOffset.length())
      : '';
  }

  private preview(point: Vector3, event: ToolPointerEvent): void {
    if (!this.base || !this.source || !this.ctx) return;
    this.currentOffset.copy(point).sub(this.base);
    if (this.currentOffset.lengthSq() > 0) this.lastDirection.copy(this.currentOffset).normalize();
    const matrix = new Matrix4().makeTranslation(this.currentOffset.x, this.currentOffset.y, this.currentOffset.z);
    const copy = this.copyFor(event);
    this.live.show(this.ctx, this.source, matrix, { copy, role: copy ? 'selectionSpace' : 'ink' });
  }

  private commit(offset: Vector3, copy: boolean): boolean {
    const ctx = this.ctx;
    const source = this.source;
    if (!ctx || !source || offset.lengthSq() === 0) return false;
    const saved = { source, offset: offset.clone(), copy };
    const ok = ctx.history.run('Move', (entities) => this.apply(entities, source, offset, copy));
    if (ok) this.lastMove = saved;
    this.resetOperation();
    return ok;
  }

  private apply(
    entities: ToolContext['model']['root'],
    source: TransformSource,
    offset: Vector3,
    copy: boolean,
    count = 1,
    divide = false,
  ): void {
    const step = divide ? offset.clone().divideScalar(count) : offset;
    const matrices: Matrix4[] = [];
    for (let i = 1; i <= count; i++) {
      const delta = step.clone().multiplyScalar(i);
      matrices.push(new Matrix4().makeTranslation(delta.x, delta.y, delta.z));
    }
    applyTransform(entities, source, matrices, { copy, sections: 'alongNormal' });
  }

  private copyFor(event: ToolPointerEvent): boolean {
    return this.copyOverride ?? event.modifiers.copy;
  }

  private directionForTyped(distance: number, fallback: Vector3): Vector3 | null {
    const locked = this.ctx?.inference.lockedLine;
    const direction = fallback.lengthSq() > 0 ? fallback.clone().normalize() : locked?.dir.clone();
    return direction && direction.lengthSq() > 0 ? direction.multiplyScalar(distance) : null;
  }

  private resetOperation(): void {
    this.copyOverride = null; // a tap of Ctrl lasts for one operation
    this.source = null;
    this.base = null;
    this.currentOffset.set(0, 0, 0);
    this.pressedAtBase = false;
    this.ctx?.inference.clearLocks();
    this.live.clear(this.ctx);
    this.ctx?.overlay.setSegments([]);
    this.ctx?.overlay.setRubberBand(null);
  }
}
