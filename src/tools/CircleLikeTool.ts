import { Vector3 } from 'three';
import { type Basis, from2D, to2D } from '../core/geometry';
import type { Curve } from '../core/Curve';
import { addPolyline } from '../core/ops/addPolyline';
import { POINT_EPS } from '../core/tolerance';
import { parseLength, parseSegments } from '../units/parse';
import { ShapeTool } from './ShapeTool';
import type { ToolContext } from './Tool';

const MIN_SEGMENTS = 3;
const MAX_SEGMENTS = 999;

/**
 * Shared centre-then-radius flow for Circle and Polygon: click the centre, then the radius, or type a
 * radius in the measurements box. `Ns` sets the segment/side count, before the first click or during
 * the operation.
 */
export abstract class CircleLikeTool extends ShapeTool {
  protected abstract readonly curveKind: Curve['kind'];
  protected abstract readonly defaultSegments: number;
  /** Which preference sets the default count. */
  protected abstract readonly segmentsPreference: 'circleSegments' | 'polygonSides';
  protected segments = 0;

  activate(ctx: ToolContext): void {
    super.activate(ctx);
    this.segments = ctx.preferences?.[this.segmentsPreference] ?? this.defaultSegments;
  }

  /** The radius vertices sit at; polygon can widen this past the typed/dragged radius. */
  protected effectiveRadius(radius: number): number {
    return radius;
  }

  protected shapePoints(_start: Vector3, current: Vector3, basis: Basis): Vector3[] {
    const p = to2D(basis, current);
    const radius = Math.hypot(p.x, p.y);
    const angle0 = radius > 1e-9 ? Math.atan2(p.y, p.x) : 0;
    const r = this.effectiveRadius(radius);
    const points: Vector3[] = [];
    for (let i = 0; i < this.segments; i++) {
      const a = angle0 + (i / this.segments) * Math.PI * 2;
      points.push(from2D(basis, { x: r * Math.cos(a), y: r * Math.sin(a) }));
    }
    return points;
  }

  protected commit(ctx: ToolContext, start: Vector3, current: Vector3, basis: Basis, points: Vector3[]): void {
    const p = to2D(basis, current);
    const radius = Math.hypot(p.x, p.y);
    ctx.history.run(this.label, (entities) =>
      addPolyline(entities, points, {
        closed: true,
        curve: { kind: this.curveKind, center: start.clone(), normal: basis.n.clone(), radius },
      }),
    );
  }

  onVcbInput(text: string): boolean {
    const ctx = this.ctx;
    if (!ctx) return false;

    const segs = parseSegments(text);
    if (segs !== null) {
      this.segments = Math.min(MAX_SEGMENTS, Math.max(MIN_SEGMENTS, segs));
      this.refreshPreview();
      return true;
    }

    if (!this.start || !this.basis) return false;
    const r = parseLength(text, ctx.units.unit);
    if (r === null || r <= 0) return false;
    const aim = this.current ? to2D(this.basis, this.current) : null;
    // A pointer still resting on the centre shows no direction: then it is the plane's first axis.
    const dir = aim && Math.hypot(aim.x, aim.y) > POINT_EPS ? aim : { x: 1, y: 0 };
    const len = Math.hypot(dir.x, dir.y);
    this.commitAt(from2D(this.basis, { x: (dir.x / len) * r, y: (dir.y / len) * r }));
    return true;
  }

  vcbLabel(): string {
    return 'Radius';
  }

  vcbValue(): string {
    const ctx = this.ctx;
    if (!ctx || !this.start || !this.current || !this.basis) return '';
    const p = to2D(this.basis, this.current);
    return ctx.units.format(Math.hypot(p.x, p.y));
  }
}
