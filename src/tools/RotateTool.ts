import { Matrix4, Plane, Vector3 } from 'three';
import { parseAngle, parseArray } from '../units/parse';
import type { ToolAction, ToolPointerEvent } from '../input/types';
import type { InferenceContext, InferenceResult } from '../render/InferenceEngine';
import type { PickFilter, PickResult } from '../render/Picker';
import type { Tool, ToolContext } from './Tool';
import {
  LiveTransform,
  applyTransform,
  rotationMatrix,
  sourceFromPointer,
  type TransformSource,
} from './transformUtils';
import { NO_SNAP_HINT } from './hints';
import { ICON_ROTATE, ROTATE_CURSOR } from './rotateCursor';

const ALL: PickFilter = { vertices: true, edges: true, faces: true, nodes: true, sections: true };
const AXES = {
  x: new Vector3(1, 0, 0),
  y: new Vector3(0, 1, 0),
  z: new Vector3(0, 0, 1),
} as const;
/** The centre marker where the click snapped to nothing, as on bare ground. */

interface LastRotate {
  source: TransformSource;
  center: Vector3;
  axis: Vector3;
  reference: Vector3;
  angle: number;
  copy: boolean;
}

/** Rotates selected geometry around a face/locked axis; Ctrl copies and arrays are one undo step. */
export class RotateTool implements Tool {
  readonly id = 'rotate';
  readonly touchToggles = ['copy', 'axisLocks', 'parallelLock', 'lockInference', 'noSnap'] as const;
  readonly label = 'Rotate';
  readonly shortcut = 'q';
  readonly cursor = ROTATE_CURSOR;
  readonly icon = ICON_ROTATE;
  readonly pickFilter = ALL;

  private ctx: ToolContext | null = null;
  private source: TransformSource | null = null;
  private center: Vector3 | null = null;
  private axis = AXES.z.clone();
  /** An axis chosen with an arrow key; it wins over the surface under the cursor until the operation ends. */
  private lockedAxis: Vector3 | null = null;
  private reference: Vector3 | null = null;
  private angle = 0;
  private currentCopy = false;
  private copyOverride: boolean | null = null;
  private lastRotate: LastRotate | null = null;
  /** Before the centre: nothing is selected and a click under the cursor would have nothing to turn. */
  private nothingHere = false;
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

  /** None while the angle is set: it comes from the pointer ray alone, so no snap marker follows the cursor. */
  inferenceContext(): InferenceContext | null {
    if (this.reference) return null;
    return {
      start: this.center,
      plane: this.center ? { normal: this.axis, d: this.axis.dot(this.center) } : null,
    };
  }

  onPointerDown(event: ToolPointerEvent): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const point = event.inference?.point ?? event.pick?.point;
    if (!this.center) {
      const source = this.sourceAt(event.pick);
      this.nothingHere = !source;
      if (!source || !point) return;
      this.lastRotate = null;
      this.source = source;
      this.center = point.clone();
      this.axis.copy(this.axisAt(event.pick)).normalize();
      this.reference = null;
      ctx.inference.clearLocks();
      this.showCentre(event.inference);
      this.showProtractor();
      return;
    }
    if (!this.reference) {
      if (!point) return;
      const direction = point.clone().sub(this.center);
      direction.addScaledVector(this.axis, -direction.dot(this.axis));
      if (direction.lengthSq() < 1e-12) return;
      this.reference = direction.normalize();
      this.showProtractor();
      return;
    }
    const angle = this.angleAt(event);
    if (angle !== null) this.commit(this.snappedAngle(angle, event), this.copyFor(event));
  }

  onPointerMove(event: ToolPointerEvent): void {
    if (!this.ctx) return;
    if (!this.center) {
      this.showHover(event);
      return;
    }
    this.currentCopy = this.copyFor(event);
    if (!this.reference) {
      this.showProtractor();
      return;
    }
    const angle = this.angleAt(event);
    if (angle === null) return;
    this.angle = this.snappedAngle(angle, event);
    const matrix = rotationMatrix(this.center, this.axis, this.angle);
    this.live.show(this.ctx, this.source!, matrix, {
      copy: this.currentCopy,
      role: this.currentCopy ? 'selectionSpace' : 'ink',
    });
    this.showProtractor();
  }

  /** Press–drag–release: releasing after a drag is the next click, at the release point. */
  onPointerUp(event: ToolPointerEvent): void {
    if (event.dragged && this.center) this.onPointerDown(event);
  }

  onAction(action: ToolAction): boolean {
    const ctx = this.ctx;
    if (!ctx) return false;
    if (action.type === 'lockAxis') {
      this.axis.copy(
        action.axis === 'parallel'
          ? (ctx.inference.edgeReference?.directionFrom(ctx.inference.edgeReference.start) ?? this.axis)
          : AXES[action.axis],
      );
      this.lockedAxis = this.axis.clone(); // also before the centre is clicked: it is the protractor's plane then
      // No inference lock: the reference point lies in the plane across the axis, not along it.
      if (this.center) {
        this.reference = null;
        this.live.clear(ctx);
        this.showProtractor();
      }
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
      const last = this.lastRotate;
      if (!last || !last.copy || array.count < 1 || ctx.history.undoLabel !== 'Rotate') return false;
      return ctx.history.replaceLast('Rotate', (entities) => this.apply(entities, last, array.count, array.divide));
    }
    const degrees = parseAngle(text);
    if (degrees === null) return false;
    const angle = (degrees * Math.PI) / 180;
    if (!this.center) {
      const last = this.lastRotate;
      if (!last || ctx.history.undoLabel !== 'Rotate') return false;
      const updated = { ...last, angle };
      const ok = ctx.history.replaceLast('Rotate', (entities) => this.apply(entities, updated));
      if (ok) this.lastRotate = updated;
      return ok;
    }
    if (!this.source || !this.reference) return false;
    return this.commit(angle, this.copyOverride ?? false);
  }

  cancel(): void {
    this.resetOperation();
    this.lastRotate = null;
  }

  statusText(): string {
    const on = this.copyOverride ? 'Copy on (tap Ctrl to turn it off). ' : '';
    if (!this.center && this.nothingHere)
      return 'Nothing to rotate here. Select what to rotate first, or click on an edge, face, group or component.';
    if (!this.center)
      return `${on}Click the rotation centre, then a reference direction and angle. Arrows lock the axis; Ctrl copies. ${NO_SNAP_HINT}`;
    if (!this.reference)
      return `${on}Click a reference direction in the rotation plane, or type an angle. Arrows lock the axis. ${NO_SNAP_HINT}`;
    return `${on}Click the angle or type degrees. Ctrl copies; type 3x or /3 after a copy for a radial array. ${NO_SNAP_HINT} Esc cancels.`;
  }

  vcbLabel(): string {
    return 'Angle';
  }

  vcbValue(): string {
    return this.center && this.reference ? `${((this.angle * 180) / Math.PI).toFixed(1)}°` : '';
  }

  private angleAt(event: ToolPointerEvent): number | null {
    if (!this.ctx || !this.center || !this.reference) return null;
    const ray = this.ctx.picker.ray(event.x, event.y);
    const plane = new Plane(this.axis, -this.axis.dot(this.center));
    const point = ray.intersectPlane(plane, new Vector3());
    if (!point) return null;
    const direction = point.sub(this.center);
    direction.addScaledVector(this.axis, -direction.dot(this.axis));
    if (direction.lengthSq() < 1e-12) return null;
    direction.normalize();
    const perpendicular = new Vector3().crossVectors(this.axis, this.reference);
    return Math.atan2(direction.dot(perpendicular), direction.dot(this.reference));
  }

  private snappedAngle(angle: number, event: ToolPointerEvent): number {
    if (event.modifiers.noSnap || !this.center || !this.ctx || !this.reference) return angle;
    const ray = this.ctx.picker.ray(event.x, event.y);
    const plane = new Plane(this.axis, -this.axis.dot(this.center));
    const point = ray.intersectPlane(plane, new Vector3());
    if (!point || point.distanceTo(this.center) > this.ctx.camera.worldPerPixel() * 80) return angle;
    const snap = Math.PI / 12;
    return Math.round(angle / snap) * snap;
  }

  private commit(angle: number, copy: boolean): boolean {
    const ctx = this.ctx;
    if (!ctx || !this.source || !this.center || !this.reference || Math.abs(angle) < 1e-12) return false;
    const last: LastRotate = {
      source: this.source,
      center: this.center.clone(),
      axis: this.axis.clone(),
      reference: this.reference.clone(),
      angle,
      copy,
    };
    const ok = ctx.history.run('Rotate', (entities) => this.apply(entities, last));
    if (ok) this.lastRotate = last;
    this.resetOperation();
    return ok;
  }

  private apply(entities: ToolContext['model']['root'], last: LastRotate, count = 1, divide = false): void {
    const step = divide ? last.angle / count : last.angle;
    const matrices: Matrix4[] = [];
    for (let i = 1; i <= count; i++) matrices.push(rotationMatrix(last.center, last.axis, step * i));
    applyTransform(entities, last.source, matrices, { copy: last.copy, sections: 'turn' });
  }

  /**
   * The rotation axis for a click on `pick`: the arrow-locked axis, else the normal of the surface
   * under the cursor (a face of the edited container, or of a group or component under it), else Z.
   */
  private axisAt(pick: PickResult | null): Vector3 {
    if (this.lockedAxis) return this.lockedAxis;
    const normal = pick?.kind === 'node' ? pick.surfaceNormal : pick?.faceHit?.face.normal;
    return normal ?? AXES.z;
  }

  /**
   * What a centre clicked over `pick` turns: the selection, else what is under the cursor. With
   * nothing selected a corner alone does not count: the centre would be on it, so it could not move.
   */
  private sourceAt(pick: PickResult | null): TransformSource | null {
    const ctx = this.ctx!;
    const source = sourceFromPointer(ctx.selection, ctx.model.activeEntities, pick);
    if (!source || ctx.selection.size) return source;
    const whole =
      source.edgeIds.length ||
      source.faceIds.length ||
      source.groupIds.length ||
      source.instanceIds.length ||
      source.sectionIds?.length;
    return whole ? source : null;
  }

  /**
   * Before the centre is clicked: the protractor follows the cursor, lying on the surface under it,
   * unless nothing is selected and there is nothing under the cursor to turn.
   */
  private showHover(event: ToolPointerEvent): void {
    const ctx = this.ctx!;
    const point = event.inference?.point ?? event.pick?.point;
    this.nothingHere = !this.sourceAt(event.pick);
    if (!point || this.nothingHere) {
      ctx.overlay.setProtractor(null);
      return;
    }
    ctx.overlay.setProtractor(point, this.axisAt(event.pick).clone().normalize(), ctx.camera.worldPerPixel() * 80);
  }

  /** Keeps the snap marker of the centre click on the centre for the rest of the operation. */
  private showCentre(inference: InferenceResult | null | undefined): void {
    const shape = inference?.shape ?? 'none';
    this.ctx!.overlay.setAnchor(
      shape === 'none'
        ? { point: this.center!, shape: 'circle', role: 'ink' }
        : { point: this.center!, shape, role: inference!.role, barDir: inference!.barDir },
    );
  }

  private showProtractor(): void {
    if (!this.ctx || !this.center) return;
    this.ctx.overlay.setProtractor(this.center, this.axis, this.ctx.camera.worldPerPixel() * 80);
  }

  private copyFor(event: ToolPointerEvent): boolean {
    return this.copyOverride ?? event.modifiers.copy;
  }

  private resetOperation(): void {
    this.copyOverride = null; // a tap of Ctrl lasts for one operation
    this.source = null;
    this.center = null;
    this.reference = null;
    this.lockedAxis = null;
    this.nothingHere = false;
    this.angle = 0;
    this.live.clear(this.ctx);
    this.ctx?.inference.clearLocks();
    this.ctx?.overlay.setSegments([]);
    this.ctx?.overlay.setProtractor(null);
    this.ctx?.overlay.setAnchor(null);
  }
}
