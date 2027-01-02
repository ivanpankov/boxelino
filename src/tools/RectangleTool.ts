import type { Vector3 } from 'three';
import { type Basis, from2D, type PlaneDef, to2D } from '../core/geometry';
import { addPolyline } from '../core/ops/addPolyline';
import { parseLengthList } from '../units/parse';
import { ShapeTool } from './ShapeTool';
import { planeThroughCorners } from './drawingPlane';
import { NO_SNAP_HINT } from './hints';
import type { ToolContext } from './Tool';

/**
 * Draws a rectangle on the drawing plane: two clicks, or press–drag– release, for opposite corners.
 * Sides are axis-aligned within the plane. `w,h` in the measurements box sets exact sizes; a single
 * value sets only the width, keeping the live height; either can be negative to flip which side of
 * the first corner it goes.
 */
export class RectangleTool extends ShapeTool {
  readonly id = 'rectangle';
  readonly label = 'Rectangle';
  readonly shortcut = 'r';
  readonly icon = '<rect x="4.5" y="6.5" width="15" height="11" rx="0.5"/>';

  protected shapePoints(start: Vector3, current: Vector3, basis: Basis): Vector3[] {
    const p0 = to2D(basis, start);
    const p1 = to2D(basis, current);
    return [
      from2D(basis, { x: p0.x, y: p0.y }),
      from2D(basis, { x: p1.x, y: p0.y }),
      from2D(basis, { x: p1.x, y: p1.y }),
      from2D(basis, { x: p0.x, y: p1.y }),
    ];
  }

  /** The second point is a corner, so a guessed plane turns to hold it, as across an open box. */
  protected override turnedPlane(start: Vector3, current: Vector3): PlaneDef | null {
    return planeThroughCorners(start, current);
  }

  protected commit(ctx: ToolContext, _start: Vector3, _current: Vector3, _basis: Basis, points: Vector3[]): void {
    ctx.history.run('Rectangle', (entities) => addPolyline(entities, points, { closed: true }));
  }

  statusText(): string {
    return this.start
      ? `Click the opposite corner, or type w,h and press Enter. Arrow keys lock the plane. ${NO_SNAP_HINT}`
      : `Click the first corner of the rectangle. ${NO_SNAP_HINT}`;
  }

  vcbLabel(): string {
    return 'Size';
  }

  vcbValue(): string {
    const ctx = this.ctx;
    if (!ctx || !this.start || !this.current || !this.basis) return '';
    const p0 = to2D(this.basis, this.start);
    const p1 = to2D(this.basis, this.current);
    return `${ctx.units.format(Math.abs(p1.x - p0.x))}, ${ctx.units.format(Math.abs(p1.y - p0.y))}`;
  }

  onVcbInput(text: string): boolean {
    const ctx = this.ctx;
    if (!ctx || !this.start || !this.basis) return false;
    const values = parseLengthList(text, ctx.units.unit);
    if (!values || values.length === 0 || values.length > 2) return false;

    const p0 = to2D(this.basis, this.start);
    const live = this.current ? to2D(this.basis, this.current) : null;
    const liveW = live ? live.x - p0.x : 0;
    const liveH = live ? live.y - p0.y : 0;

    const finalW = widthWithSign(values[0]!, liveW);
    const finalH = values.length > 1 ? widthWithSign(values[1]!, liveH) : liveH;
    const point = from2D(this.basis, { x: p0.x + finalW, y: p0.y + finalH });
    this.commitAt(point);
    return true;
  }
}

/** A typed dimension keeps the live drag's side unless the typed value itself is negative, which flips it. */
function widthWithSign(typed: number, live: number): number {
  const side = live < 0 ? -1 : 1;
  return Math.abs(typed) * (typed < 0 ? -side : side);
}
