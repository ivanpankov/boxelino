import { Matrix3, Matrix4, Vector3 } from 'three';
import { ALIGN_ANGLE_EPS } from '../tolerance';

/** A turn about a unit `axis`, by `angle` radians in (0, π]. */
export interface Turn {
  axis: Vector3;
  angle: number;
}

/** Below this, a cosine or a projected length counts as nothing: the angle it stands for is within tolerance. */
const NOTHING = Math.sin(ALIGN_ANGLE_EPS);

/**
 * The turn that leaves a face with normal `source` parallel to one with normal `target`, or null when
 * there is nothing to turn. Both are unit vectors in world space, each on the side of its face that
 * the person sees.
 *
 * It is the smallest such turn. At a right angle both ways are equal, and the source ends facing
 * against the target. `flip` gives the other parallel orientation.
 */
export function alignTurn(source: Vector3, target: Vector3, flip: boolean): Turn | null {
  const along = source.dot(target);
  const goal = target.clone();
  if (along <= NOTHING) goal.negate();
  if (flip) goal.negate();
  const cross = new Vector3().crossVectors(source, goal);
  const angle = Math.atan2(cross.length(), source.dot(goal));
  if (angle <= ALIGN_ANGLE_EPS) return null;
  if (angle >= Math.PI - ALIGN_ANGLE_EPS) return { axis: turnOverAxis(source), angle: Math.PI };
  return { axis: cross.normalize(), angle };
}

/**
 * The axis of a half turn, which the two normals do not give: the line in the source face that
 * stands as upright as the face allows, or the one along red where the face is level.
 */
function turnOverAxis(source: Vector3): Vector3 {
  const upright = inFace(new Vector3(0, 0, 1), source);
  return upright.length() > NOTHING ? upright.normalize() : inFace(new Vector3(1, 0, 0), source).normalize();
}

/** `v` without its part along the unit normal. */
function inFace(v: Vector3, normal: Vector3): Vector3 {
  return v.addScaledVector(normal, -v.dot(normal));
}

export interface AlignInput {
  /** Where the edited container sits in the world (`Model.space.matrix`). */
  space: Matrix4;
  /** The point that stays where it is, in the edited container's space. */
  pivot: Vector3;
  /** The two faces' normals on the side the person sees, in the edited container's space. */
  source: Vector3;
  target: Vector3;
  flip: boolean;
}

export interface Alignment {
  /** The turn as a matrix in the edited container's space. */
  matrix: Matrix4;
  /** The angle turned in the world, in radians. */
  angle: number;
}

/**
 * `alignTurn` for faces of the edited container's space. The turn is made in the world and carried
 * back, because a container scaled unevenly keeps neither angles nor rotations: `matrix` need not
 * be a pure rotation, while what it does to the world is one. Null when there is nothing to turn.
 */
export function alignment({ space, pivot, source, target, flip }: AlignInput): Alignment | null {
  // Normals go to the world by the inverse transpose, which keeps them on the same side of their face.
  const toWorld = new Matrix3().getNormalMatrix(space);
  const world = (n: Vector3) => n.clone().applyMatrix3(toWorld).normalize();
  const turn = alignTurn(world(source), world(target), flip);
  if (!turn) return null;
  const at = pivot.clone().applyMatrix4(space);
  const rotation = new Matrix4()
    .makeTranslation(at.x, at.y, at.z)
    .multiply(new Matrix4().makeRotationAxis(turn.axis, turn.angle))
    .multiply(new Matrix4().makeTranslation(-at.x, -at.y, -at.z));
  return { matrix: space.clone().invert().multiply(rotation).multiply(space), angle: turn.angle };
}
