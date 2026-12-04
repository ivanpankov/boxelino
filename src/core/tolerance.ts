/** Kernel tolerances, in millimetres. Keep every epsilon here. */

/** Points closer than this are the same point. */
export const POINT_EPS = 1e-3;
/** A point is on a plane if its distance to the plane is below this. */
export const PLANE_EPS = 1e-3;
/** A line whose unit direction leans out of a plane by less than this (about 0.06°) runs in it. */
export const IN_PLANE_EPS = 1e-3;
/** Unit vectors whose cross product is shorter than this are parallel. */
export const PARALLEL_EPS = 1e-7;
/** Align takes faces within this angle (radians, 0.001°) as parallel, or as at right angles. */
export const ALIGN_ANGLE_EPS = (0.001 * Math.PI) / 180;
