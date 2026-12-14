import { Plane, Vector3 } from 'three';
import type { ToolAction, ToolPointerEvent } from '../input/types';
import type { InferenceContext } from '../render/InferenceEngine';
import type { PickFilter } from '../render/Picker';
import { parseAngle, parseSlope } from '../units/parse';
import type { Tool, ToolContext } from './Tool';
import { NO_SNAP_HINT } from './hints';
import { iconCursor } from './iconCursor';

const ALL: PickFilter = { vertices: true, edges: true, faces: true };
const AXES = { x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0), z: new Vector3(0, 0, 1) } as const;
const RADIUS_PX = 80;
const SNAP = Math.PI / 12;

/**
 * Protractor. Click the centre, a reference direction, then the angle: the result is a guide line
 * through the centre at that angle. The protractor lies on the face under the cursor, or on the plane
 * locked with the arrow keys (ground by default). VCB: degrees, or a slope as `rise:run`.
 */
export class ProtractorTool implements Tool {
  readonly id = 'protractor';
  readonly touchToggles = ['axisLocks', 'lockInference', 'noSnap'] as const;
  readonly label = 'Protractor';
  readonly shortcut = 'k';
  readonly icon =
    '<path d="M3 18a9 9 0 0 1 18 0z"/><path d="M12 18l5-6M6 18v-2M8 18v-1M10 18v-1M14 18v-1M16 18v-1M18 18v-2"/>';
  readonly cursor = iconCursor(this.icon, 'crosshair');
  readonly pickFilter = ALL;

  private ctx: ToolContext | null = null;
  private center: Vector3 | null = null;
  private axis = AXES.z.clone();
  private reference: Vector3 | null = null;
  private angle = 0;

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
  }

  deactivate(): void {
    this.cancel();
    this.ctx = null;
  }

  inferenceContext(): InferenceContext {
    return {
      start: this.center,
      plane: this.center ? { normal: this.axis, d: this.axis.dot(this.center) } : null,
    };
  }

  onPointerDown(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const point = e.inference?.point ?? e.pick?.point;
    if (!this.center) {
      if (!point) return;
      this.center = point.clone();
      if (e.pick?.faceHit) this.axis.copy(e.pick.faceHit.face.normal).normalize();
      ctx.inference.clearLocks();
      this.showProtractor();
      return;
    }
    if (!this.reference) {
      if (!point) return;
      const dir = this.inPlane(point.clone().sub(this.center));
      if (!dir) return;
      this.reference = dir;
      this.showProtractor();
      return;
    }
    const angle = this.angleAt(e);
    if (angle !== null) this.commit(this.snapped(angle, e));
  }

  onPointerMove(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    if (!ctx || !this.center) return;
    this.showProtractor();
    if (!this.reference) return;
    const angle = this.angleAt(e);
    if (angle === null) return;
    this.angle = this.snapped(angle, e);
    const dir = this.directionAt(this.angle);
    const length = ctx.camera.worldPerPixel() * RADIUS_PX;
    ctx.overlay.setRubberBand(this.center, this.center.clone().addScaledVector(dir, length), 'guide');
    ctx.overlay.setTooltip(`${((this.angle * 180) / Math.PI).toFixed(1)}°`, e.x, e.y);
  }

  /** Press–drag–release: releasing after a drag is the next click, at the release point. */
  onPointerUp(e: ToolPointerEvent): void {
    if (e.dragged && this.center) this.onPointerDown(e);
  }

  onAction(a: ToolAction): boolean {
    const ctx = this.ctx;
    if (!ctx) return false;
    if (a.type === 'lockAxis' && a.axis !== 'parallel') {
      this.axis.copy(AXES[a.axis]);
      if (this.center) {
        this.reference = null;
        this.showProtractor();
      }
      return true;
    }
    return false;
  }

  /** `45` or `45°` (degrees), or `1:2` (rise:run). Counter-clockwise from the reference, seen along the axis. */
  onVcbInput(text: string): boolean {
    if (!this.center || !this.reference) return false;
    const slope = parseSlope(text);
    const degrees = slope !== null ? (Math.atan(slope) * 180) / Math.PI : parseAngle(text);
    return degrees === null ? false : this.commit((degrees * Math.PI) / 180);
  }

  cancel(): void {
    this.center = null;
    this.reference = null;
    this.angle = 0;
    this.axis.copy(AXES.z);
    this.ctx?.inference.clearLocks();
    this.ctx?.overlay.setProtractor(null);
    this.ctx?.overlay.setRubberBand(null);
    this.ctx?.overlay.setTooltip(null);
  }

  statusText(): string {
    if (!this.center) {
      return `Click the centre of the angle. The protractor lies on the face under the cursor. ${NO_SNAP_HINT}`;
    }
    if (!this.reference) return `Click a reference direction. Arrows lock the protractor plane. ${NO_SNAP_HINT}`;
    return `Click the angle to make a guide line, or type degrees or a slope like 1:2. ${NO_SNAP_HINT} Esc cancels.`;
  }

  vcbLabel(): string {
    return 'Angle';
  }

  vcbValue(): string {
    return this.center && this.reference ? `${((this.angle * 180) / Math.PI).toFixed(1)}°` : '';
  }

  // ----------------------------------------------------------------- helpers

  private inPlane(v: Vector3): Vector3 | null {
    const dir = v.clone().addScaledVector(this.axis, -v.dot(this.axis));
    return dir.lengthSq() < 1e-12 ? null : dir.normalize();
  }

  private pointerOnPlane(e: ToolPointerEvent): Vector3 | null {
    if (!this.ctx || !this.center) return null;
    const plane = new Plane(this.axis, -this.axis.dot(this.center));
    return this.ctx.picker.ray(e.x, e.y).intersectPlane(plane, new Vector3());
  }

  private angleAt(e: ToolPointerEvent): number | null {
    const point = this.pointerOnPlane(e);
    if (!point || !this.center || !this.reference) return null;
    const dir = this.inPlane(point.sub(this.center));
    if (!dir) return null;
    const perpendicular = new Vector3().crossVectors(this.axis, this.reference);
    return Math.atan2(dir.dot(perpendicular), dir.dot(this.reference));
  }

  /** Snaps to 15° steps when the pointer is near the protractor, free when far, and free while Alt is held. */
  private snapped(angle: number, e: ToolPointerEvent): number {
    if (e.modifiers.noSnap) return angle;
    const point = this.pointerOnPlane(e);
    if (!point || !this.center || !this.ctx) return angle;
    if (point.distanceTo(this.center) > this.ctx.camera.worldPerPixel() * RADIUS_PX) return angle;
    return Math.round(angle / SNAP) * SNAP;
  }

  private directionAt(angle: number): Vector3 {
    const perpendicular = new Vector3().crossVectors(this.axis, this.reference!);
    return this.reference!.clone().multiplyScalar(Math.cos(angle)).addScaledVector(perpendicular, Math.sin(angle));
  }

  private commit(angle: number): boolean {
    const ctx = this.ctx;
    if (!ctx || !this.center || !this.reference) return false;
    const origin = this.center.clone();
    const dir = this.directionAt(angle);
    const ok = ctx.history.run('Guide', (entities) => entities.addGuideLine(origin, dir));
    this.cancel();
    return ok;
  }

  private showProtractor(): void {
    if (!this.ctx || !this.center) return;
    this.ctx.overlay.setProtractor(this.center, this.axis, this.ctx.camera.worldPerPixel() * RADIUS_PX);
  }
}
