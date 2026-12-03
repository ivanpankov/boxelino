import type { Vector3 } from 'three';

/** An infinite construction line through `origin` (`dir` is a unit vector). */
export interface GuideLine {
  id: number;
  kind: 'line';
  origin: Vector3;
  dir: Vector3;
}

/** A construction point, optionally remembering where its dashed line starts. */
export interface GuidePoint {
  id: number;
  kind: 'point';
  position: Vector3;
  from?: Vector3;
}

export type Guide = GuideLine | GuidePoint;
