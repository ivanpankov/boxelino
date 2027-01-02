import { Vector3 } from 'three';
import type { Face } from '../core/Face';
import type { PlaneDef } from '../core/geometry';
import { PLANE_EPS } from '../core/tolerance';
import { HORIZONTAL_VIEW } from '../render/InferenceEngine';

const AXES = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)] as const;

export interface DrawingPlaneContext {
  /** An arrow-key axis lock, chosen for the plane rather than a direction (→ x, ← y, ↑ z). */
  axisLock: 'x' | 'y' | 'z' | null;
  /** Where the shape's first point landed, once there is one. */
  firstPoint: Vector3 | null;
  /** The face under the cursor when the first point was placed, if any. */
  faceAtFirstClick: Face | null;
  /** Whether the first point was placed on a point, edge or face of the model. */
  onModel: boolean;
  /** The viewing direction, in the edited container's space. */
  forward: Vector3;
}

/**
 * The plane a shape tool draws on. In order: the arrow-key lock (through the first point, normal to
 * the chosen axis); the face under the cursor at the first click; for a first point on nothing of
 * the model, the level plane through it, unless the view is nearly level; else the axis plane that
 * faces the camera most.
 */
export function pickDrawingPlane(ctx: DrawingPlaneContext): PlaneDef {
  const origin = ctx.firstPoint ?? new Vector3();

  if (ctx.axisLock && ctx.firstPoint) {
    const n = axisVector(ctx.axisLock);
    return { n, d: n.dot(origin) };
  }
  if (ctx.faceAtFirstClick) {
    return { n: ctx.faceAtFirstClick.normal.clone(), d: ctx.faceAtFirstClick.d };
  }
  const level = !ctx.onModel && Math.abs(ctx.forward.z) >= HORIZONTAL_VIEW;
  const n = (level ? AXES[2] : mostFacing(ctx.forward)).clone();
  return { n, d: n.dot(origin) };
}

/** The axis plane that holds both corners of a rectangle, or null if none or more than one does. */
export function planeThroughCorners(a: Vector3, b: Vector3): PlaneDef | null {
  const shared = AXES.filter((axis) => Math.abs(axis.dot(a) - axis.dot(b)) < PLANE_EPS);
  if (shared.length !== 1) return null;
  const n = shared[0]!.clone();
  return { n, d: n.dot(a) };
}

/** The axis closest to the viewing direction: red, then green, on a tie. */
function mostFacing(forward: Vector3): Vector3 {
  return AXES.reduce(
    (best, axis) => (Math.abs(axis.dot(forward)) > Math.abs(best.dot(forward)) ? axis : best),
    AXES[0],
  );
}

function axisVector(axis: 'x' | 'y' | 'z'): Vector3 {
  return AXES[{ x: 0, y: 1, z: 2 }[axis]]!.clone();
}
