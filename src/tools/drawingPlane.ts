import { Vector3 } from 'three';
import type { Face } from '../core/Face';
import type { PlaneDef } from '../core/geometry';
import type { CameraController } from '../render/CameraController';

const AXES = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)] as const;

export interface DrawingPlaneContext {
  /** An arrow-key axis lock, chosen for the plane rather than a direction (→ x, ← y, ↑ z). */
  axisLock: 'x' | 'y' | 'z' | null;
  /** Where the shape's first point landed, once there is one. */
  firstPoint: Vector3 | null;
  /** The face under the cursor when the first point was placed, if any. */
  faceAtFirstClick: Face | null;
  camera: CameraController;
}

/**
 * The plane a shape tool draws on. In order: the arrow-key lock (through the first point, normal to
 * the chosen axis), the face under the cursor at the first click, then — before there is a first
 * point, or when neither of those apply — the ground, falling back to whichever axis-aligned plane
 * faces the camera most, so a side view still gets a plane it can see edge-on from above.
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
  const { forward } = ctx.camera.basis();
  let best = AXES[2]!;
  let bestDot = -Infinity;
  for (const axis of AXES) {
    const dot = Math.abs(axis.dot(forward));
    if (dot > bestDot) {
      bestDot = dot;
      best = axis;
    }
  }
  const n = best.clone();
  return { n, d: n.dot(origin) };
}

function axisVector(axis: 'x' | 'y' | 'z'): Vector3 {
  return AXES[{ x: 0, y: 1, z: 2 }[axis]]!.clone();
}
