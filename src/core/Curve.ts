import type { Vector3 } from 'three';

/**
 * A circle, arc or polygon: a group of edges that select and erase as one. Removed once its last edge
 * goes (`ops/addPolyline.ts`, `ops/erase.ts`).
 */
export interface Curve {
  readonly id: string;
  readonly kind: 'circle' | 'arc' | 'polygon';
  readonly center: Vector3;
  readonly normal: Vector3;
  readonly radius: number;
}
