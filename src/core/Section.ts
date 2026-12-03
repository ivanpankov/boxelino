import { Plane, Vector3 } from 'three';

type Point3 = [number, number, number];

/**
 * A section plane: it hides everything on its front side, the side `normal` points to. Plain data, so
 * undo and files copy it as it is. At most one plane per container is active.
 */
export interface SectionPlane {
  id: number;
  /** A point on the plane, in its container's space (mm). */
  origin: Point3;
  /** Unit vector towards the side that is cut away. */
  normal: Point3;
  active: boolean;
  name: string;
  /** Its rectangle is not drawn or picked; it still cuts. Absent while shown, so files stay as they were. */
  hidden?: boolean;
}

export function cloneSection(s: SectionPlane): SectionPlane {
  return {
    id: s.id,
    origin: [...s.origin],
    normal: [...s.normal],
    active: s.active,
    name: s.name,
    ...(s.hidden && { hidden: true }),
  };
}

/**
 * The plane as three.js clipping wants it: three clips points whose signed distance is
 * negative, so its normal points to the side that stays.
 */
export function clippingPlaneOf(s: Pick<SectionPlane, 'origin' | 'normal'>): Plane {
  const n = new Vector3(...s.normal).normalize();
  return new Plane(n.clone().negate(), n.dot(new Vector3(...s.origin)));
}

/** True when `p` lies on the cut-away side of the plane (by more than `eps`). */
export function isClipped(s: Pick<SectionPlane, 'origin' | 'normal'>, p: Vector3, eps = 1e-6): boolean {
  const n = s.normal;
  const o = s.origin;
  return n[0] * (p.x - o[0]) + n[1] * (p.y - o[1]) + n[2] * (p.z - o[2]) > eps;
}
