import { Box3, Vector3 } from 'three';
import { parseLength } from '../units/parse';
import type { ToolAction, ToolPointerEvent } from '../input/types';
import type { PickFilter } from '../render/Picker';
import type { Tool, ToolContext } from './Tool';
import {
  LiveTransform,
  applyTransform,
  scaleMatrix,
  sourceFromPointer,
  sourcePoints,
  type TransformSource,
} from './transformUtils';
import { iconCursor } from './iconCursor';

const ALL: PickFilter = { vertices: true, edges: true, faces: true };
/** How near on screen, in CSS px, grips are on one spot. */
const SPOT_PX = 2;
interface Grip {
  point: Vector3;
  axes: number[];
  factors: Vector3;
  anchor: Vector3;
  uniform: boolean;
}

interface Scale {
  source: TransformSource;
  anchor: Vector3;
  axes: number[];
  /** Whether it scales evenly, which a single factor typed again does too. */
  even: boolean;
  factors: Vector3;
}

interface LastScale extends Scale {
  /** The size before the scale, which a size typed again is measured against. */
  size: Vector3;
}

/** Scales selected geometry with screen-picked bounding-box grips and typed factors/lengths. */
export class ScaleTool implements Tool {
  readonly id = 'scale';
  readonly touchToggles = ['fromCenter', 'uniform'] as const;
  readonly label = 'Scale';
  readonly shortcut = 's';
  /** A small square in the lower left of a frame, and an arrow from it towards the far corner. */
  readonly icon = '<path d="M3 3H21V21H3ZM3 11.4H12.6V21M12.6 11.4L17.5 6.5M13.5 6.5H17.5V10.5"/>';
  readonly cursor = iconCursor(this.icon, 'nesw-resize');
  readonly pickFilter = ALL;

  private ctx: ToolContext | null = null;
  private source: TransformSource | null = null;
  private grips: Grip[] = [];
  private activeGrip: Grip | null = null;
  private baseGrip: Grip | null = null;
  private scaleFactor = 1;
  private pressedOnGrip = false;
  private uniformActive = false;
  private fromCenterOverride: boolean | null = null;
  private uniformOverride: boolean | null = null;
  private lastScale: LastScale | null = null;
  private readonly live: LiveTransform;

  /** `previewFaceLimit`: faces above which the preview is an outline. */
  constructor(previewFaceLimit?: number) {
    this.live = new LiveTransform(previewFaceLimit);
  }

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
    this.refreshGrips();
  }

  deactivate(): void {
    this.cancel();
    this.ctx = null;
  }

  onPointerDown(event: ToolPointerEvent): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.activeGrip) {
      this.lastScale = null;
      this.source = sourceFromPointer(ctx.selection, ctx.model.activeEntities, event.pick);
      this.refreshGrips();
      const nearest = this.nearestGrip(event.x, event.y, event.thresholds.pickRadius);
      if (!nearest) return;
      this.baseGrip = nearest;
      this.activeGrip = nearest;
      this.configureGrip(event);
      this.scaleFactor = 1;
      this.pressedOnGrip = true;
      this.showGrips(nearest);
      return;
    }
    this.configureGrip(event);
    this.updateFactor(event);
    this.commit();
  }

  onPointerMove(event: ToolPointerEvent): void {
    if (!this.activeGrip) {
      this.refreshGrips(event);
      return;
    }
    this.configureGrip(event);
    this.updateFactor(event);
    this.showPreview();
  }

  onPointerUp(event: ToolPointerEvent): void {
    if (!this.pressedOnGrip) return;
    this.pressedOnGrip = false;
    if (event.dragged && this.scaleFactor !== 1) this.commit();
  }

  onAction(action: ToolAction): boolean {
    if (action.type === 'toggleFromCenter') {
      // Back off leaves it to the held key again.
      this.fromCenterOverride = this.fromCenterOverride ? null : true;
      return true;
    }
    if (action.type === 'toggleUniform') {
      this.uniformOverride = !(this.uniformOverride ?? false);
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
    const explicitLength = /(?:mm|cm|m)\s*$/i.test(text);
    const length = explicitLength ? parseLength(text, ctx.units.unit) : null;
    let factors: Vector3 | null = null;
    let perAxis = false;
    if (length !== null) {
      // Typed again after a scale, a size still counts from the size before it.
      const size = this.activeGrip ? this.bounds()?.getSize(new Vector3()) : this.lastScale?.size;
      const axis = (this.activeGrip ?? this.lastScale)?.axes[0];
      if (!size || axis === undefined || size.getComponent(axis) <= 0) return false;
      const factor = length / size.getComponent(axis);
      factors = new Vector3(factor, factor, factor);
    } else {
      const parts = text.split(',').map((part) => Number(part.trim()));
      if (!parts.length || parts.some((value) => !Number.isFinite(value))) return false;
      perAxis = parts.length === 3;
      if (parts.length === 1) factors = new Vector3(parts[0]!, parts[0]!, parts[0]!);
      else if (perAxis) factors = new Vector3(parts[0]!, parts[1]!, parts[2]!);
      else return false;
    }

    if (!this.activeGrip) {
      const last = this.lastScale;
      if (!last || ctx.history.undoLabel !== 'Scale') return false;
      const updated = { ...last, factors: appliedFactors(last.axes, factors, last.even && !perAxis) };
      const ok = ctx.history.replaceLast('Scale', (entities) => this.apply(entities, updated));
      if (ok) this.lastScale = updated;
      return ok;
    }
    return this.commit(this.scaleFromGrip(factors, perAxis));
  }

  cancel(): void {
    this.resetOperation();
    this.lastScale = null;
    this.refreshGrips();
  }

  statusText(): string {
    const on = this.fromCenterOverride ? 'From the center (tap Ctrl to stop). ' : '';
    return this.activeGrip
      ? `${on}Click or drag a destination, or type a scale factor, per-axis factors, or a target size such as 500mm. Ctrl scales from center; Shift toggles uniform.`
      : `${on}Select geometry, then click a bounding-box grip and its destination. Ctrl scales from center; Shift toggles uniform.`;
  }

  vcbLabel(): string {
    return 'Scale';
  }

  vcbValue(): string {
    return this.activeGrip ? this.scaleFactor.toFixed(3) : '';
  }

  /** Works the grips out again, highlighting the one a click at `pointer` would take. */
  private refreshGrips(pointer?: ToolPointerEvent): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.activeGrip) {
      this.source = sourceFromPointer(ctx.selection, ctx.model.activeEntities, null);
      this.grips = this.makeGrips();
      this.showGrips(pointer ? this.nearestGrip(pointer.x, pointer.y, pointer.thresholds.pickRadius) : null);
      ctx.overlay.setSegments(this.boundsSegments());
    }
  }

  private makeGrips(): Grip[] {
    const bounds = this.bounds();
    if (!bounds) return [];
    const min = bounds.min;
    const max = bounds.max;
    const mid = bounds.getCenter(new Vector3());
    const grips: Grip[] = [];
    for (const x of [min.x, mid.x, max.x]) {
      for (const y of [min.y, mid.y, max.y]) {
        for (const z of [min.z, mid.z, max.z]) {
          const axes = [x !== mid.x ? 0 : -1, y !== mid.y ? 1 : -1, z !== mid.z ? 2 : -1].filter((axis) => axis >= 0);
          if (!axes.length) continue;
          const point = new Vector3(x, y, z);
          const anchor = mid.clone();
          for (const axis of axes) {
            const value = point.getComponent(axis);
            anchor.setComponent(
              axis,
              Math.abs(value - min.getComponent(axis)) < 1e-8 ? max.getComponent(axis) : min.getComponent(axis),
            );
          }
          const factors = new Vector3(1, 1, 1);
          grips.push({ point, axes, factors, anchor, uniform: axes.length === 3 });
        }
      }
    }
    return grips;
  }

  private bounds(source = this.source): Box3 | null {
    if (!this.ctx || !source) return null;
    const points = sourcePoints(this.ctx.model.activeEntities, source);
    if (!points.length) return null;
    return new Box3().setFromPoints(points);
  }

  private boundsSegments(): [Vector3, Vector3][] {
    const bounds = this.bounds();
    if (!bounds) return [];
    const [x0, y0, z0] = bounds.min.toArray();
    const [x1, y1, z1] = bounds.max.toArray();
    const corners = [
      new Vector3(x0, y0, z0),
      new Vector3(x1, y0, z0),
      new Vector3(x1, y1, z0),
      new Vector3(x0, y1, z0),
      new Vector3(x0, y0, z1),
      new Vector3(x1, y0, z1),
      new Vector3(x1, y1, z1),
      new Vector3(x0, y1, z1),
    ];
    return [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
      [4, 5],
      [5, 6],
      [6, 7],
      [7, 4],
      [0, 4],
      [1, 5],
      [2, 6],
      [3, 7],
    ].map(([a, b]) => [corners[a!]!, corners[b!]!]);
  }

  private showGrips(active: Grip | null): void {
    this.ctx?.overlay.setGrips(
      this.grips.map((grip) => grip.point),
      active?.point ?? null,
    );
  }

  /**
   * The grip a click at this place takes: the nearest on screen within `radius`. Where others lie
   * straight behind or in front of it along one axis, on the same spot, the one of these that scales
   * the fewest axes, then the nearest to the viewer. So from straight above, a side spot keeps the
   * height, however the pointer falls among grips a fraction of a pixel apart.
   */
  private nearestGrip(x: number, y: number, radius: number): Grip | null {
    const picker = this.ctx?.picker;
    if (!picker) return null;
    const onScreen = this.grips.flatMap((grip) => {
      const screen = picker.project(grip.point);
      return screen ? [{ grip, screen }] : [];
    });
    let best: { grip: Grip; screen: { x: number; y: number }; distance: number } | null = null;
    for (const { grip, screen } of onScreen) {
      const distance = Math.hypot(screen.x - x, screen.y - y);
      if (distance <= radius && (!best || distance < best.distance)) best = { grip, screen, distance };
    }
    if (!best) return null;
    const { grip: nearest, screen: spot } = best;
    return onScreen
      .filter(
        ({ grip, screen }) =>
          differInOneAxisAtMost(grip.point, nearest.point) &&
          Math.hypot(screen.x - spot.x, screen.y - spot.y) <= SPOT_PX,
      )
      .map(({ grip }) => grip)
      .sort((a, b) => a.axes.length - b.axes.length || this.depth(a.point) - this.depth(b.point))[0]!;
  }

  /** How far a point is from the viewer: smaller is nearer. */
  private depth(point: Vector3): number {
    const { camera, picker } = this.ctx!;
    return camera.mode === 'perspective' ? picker.localEye().distanceTo(point) : picker.localForward().dot(point);
  }

  private updateFactor(event: ToolPointerEvent): void {
    if (!this.ctx || !this.activeGrip) return;
    const anchor = this.ctx.picker.project(this.activeGrip.anchor);
    const handle = this.ctx.picker.project(this.activeGrip.point);
    if (!anchor || !handle) return;
    const hx = handle.x - anchor.x;
    const hy = handle.y - anchor.y;
    const lengthSq = hx * hx + hy * hy;
    if (lengthSq < 1e-6) return;
    this.scaleFactor = ((event.x - anchor.x) * hx + (event.y - anchor.y) * hy) / lengthSq;
  }

  private configureGrip(event: ToolPointerEvent): void {
    if (!this.activeGrip || !this.baseGrip) return;
    const centered = this.fromCenterOverride ?? event.modifiers.fromCenter;
    this.uniformActive =
      this.uniformOverride ?? (event.modifiers.uniform ? !this.baseGrip.uniform : this.baseGrip.uniform);
    const anchor = centered ? (this.bounds()?.getCenter(new Vector3()) ?? this.baseGrip.anchor) : this.baseGrip.anchor;
    this.activeGrip = { ...this.baseGrip, anchor: anchor.clone() };
  }

  private showPreview(): void {
    if (!this.ctx || !this.activeGrip || !this.source) return;
    const saved = this.pointedScale();
    if (!saved) return;
    const matrix = scaleMatrix(saved.anchor, saved.factors);
    // Scale leaves section planes where they are.
    this.live.show(this.ctx, this.source, matrix, { sections: false });
  }

  /** Commits a scale, by default the one the pointer shows; one that would change nothing is dropped. */
  private commit(saved = this.pointedScale()): boolean {
    const ctx = this.ctx;
    if (!ctx || !saved || !changesSize(saved.factors)) {
      this.resetOperation();
      return false;
    }
    const size = this.bounds(saved.source)?.getSize(new Vector3()) ?? new Vector3();
    const ok = ctx.history.run('Scale', (entities) => this.apply(entities, saved));
    if (ok) this.lastScale = { ...saved, size };
    this.resetOperation();
    this.refreshGrips();
    return ok;
  }

  private pointedScale(): Scale | null {
    return this.scaleFromGrip(new Vector3(this.scaleFactor, this.scaleFactor, this.scaleFactor));
  }

  /** The scale of the active grip by these factors; `perAxis` when one was typed for each axis. */
  private scaleFromGrip(factors: Vector3, perAxis = false): Scale | null {
    if (!this.source || !this.activeGrip) return null;
    const axes = [...this.activeGrip.axes];
    const even = this.uniformOverride ?? this.uniformActive;
    return {
      source: this.source,
      anchor: this.activeGrip.anchor.clone(),
      axes,
      even,
      factors: appliedFactors(axes, factors, even && !perAxis),
    };
  }

  private apply(entities: ToolContext['model']['root'], scale: Scale): void {
    applyTransform(entities, scale.source, [scaleMatrix(scale.anchor, scale.factors)], {
      copy: false,
      sections: 'keep',
    });
  }

  private resetOperation(): void {
    this.fromCenterOverride = null; // a tap of Ctrl lasts for one operation
    this.uniformOverride = null;
    this.activeGrip = null;
    this.baseGrip = null;
    this.scaleFactor = 1;
    this.pressedOnGrip = false;
    this.live.clear(this.ctx);
    this.ctx?.overlay.setSegments([]);
    this.ctx?.overlay.setGrips([]);
  }
}

function differInOneAxisAtMost(a: Vector3, b: Vector3): boolean {
  return [0, 1, 2].filter((axis) => a.getComponent(axis) !== b.getComponent(axis)).length <= 1;
}

/**
 * What a grip on these axes scales by: evenly, the factor of its first axis everywhere; otherwise
 * each axis's own factor on the grip's axes, and 1 on the others. Three typed factors name their
 * axes themselves, so they are never applied evenly.
 */
function appliedFactors(axes: number[], factors: Vector3, even: boolean): Vector3 {
  if (even) return new Vector3().setScalar(factors.getComponent(axes[0]!));
  return new Vector3(
    axes.includes(0) ? factors.x : 1,
    axes.includes(1) ? factors.y : 1,
    axes.includes(2) ? factors.z : 1,
  );
}

function changesSize(factors: Vector3): boolean {
  const parts = factors.toArray();
  return parts.every(Number.isFinite) && parts.some((factor) => Math.abs(factor - 1) >= 1e-12);
}
