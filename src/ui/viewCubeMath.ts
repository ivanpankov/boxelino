import { Vector3 } from 'three';

/**
 * Geometry of the view cube. The cube is drawn with CSS 3D transforms in world axes,
 * so it turns with the camera. Each face has an outward normal and the directions
 * that read as "right" and "up" on it, with right × up = normal.
 */
export interface FaceDef {
  name: 'front' | 'back' | 'right' | 'left' | 'top' | 'bottom';
  label: string;
  normal: Vector3;
  right: Vector3;
  up: Vector3;
}

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const neg = (v: Vector3) => v.clone().negate();

export const FACES: readonly FaceDef[] = [
  { name: 'front', label: 'FRONT', normal: neg(Y), right: X, up: Z },
  { name: 'back', label: 'BACK', normal: Y, right: neg(X), up: Z },
  { name: 'right', label: 'RIGHT', normal: X, right: Y, up: Z },
  { name: 'left', label: 'LEFT', normal: neg(X), right: neg(Y), up: Z },
  { name: 'top', label: 'TOP', normal: Z, right: X, up: Y },
  { name: 'bottom', label: 'BOTTOM', normal: neg(Z), right: X, up: neg(Y) },
];

/**
 * The view direction a cell on a face stands for. A face is a 3 × 3 grid: the middle
 * is the face, the edge cells are the edges between faces and the corner cells are
 * the corners. `col` runs left (-1) to right (1), `row` runs bottom (-1) to top (1).
 */
export function cellDirection(face: FaceDef, col: -1 | 0 | 1, row: -1 | 0 | 1): Vector3 {
  return face.normal.clone().addScaledVector(face.right, col).addScaledVector(face.up, row);
}

/** Stable key for a direction, so cells on different faces that mean the same edge or corner match. */
export function directionKey(d: Vector3): string {
  return d
    .toArray()
    .map((v) => Math.round(v))
    .join(',');
}

type Matrix16 = number[];

/** CSS `matrix3d` values (column-major) that turn world axes into screen axes for a camera basis. */
export function cubeMatrix(right: Vector3, up: Vector3, forward: Vector3): Matrix16 {
  // Screen x = right, screen y = down (so -up), screen z = towards the viewer (so -forward).
  const col = (a: 'x' | 'y' | 'z') => [right[a], -up[a], -forward[a], 0];
  return [...col('x'), ...col('y'), ...col('z'), 0, 0, 0, 1];
}

/** `matrix3d` values that place a face of a cube of the given size, with its own x = right, y = down, z = outward. */
export function faceMatrix(face: FaceDef, size: number): Matrix16 {
  const { right: r, up: u, normal: n } = face;
  const half = size / 2;
  return [r.x, r.y, r.z, 0, -u.x, -u.y, -u.z, 0, n.x, n.y, n.z, 0, n.x * half, n.y * half, n.z * half, 1];
}
