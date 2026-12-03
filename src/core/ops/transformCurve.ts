import { Matrix3, Matrix4, Vector3 } from 'three';
import type { Curve } from '../Curve';

export interface TransformedCurve {
  center: Vector3;
  normal: Vector3;
  radius: number;
}

/** Returns circle metadata only when the affine transform keeps its plane circular. */
export function transformCurve(curve: Curve, matrix: Matrix4): TransformedCurve | null {
  const normalMatrix = new Matrix3().getNormalMatrix(matrix);
  const linear = new Matrix3().setFromMatrix4(matrix);
  const axis = Math.abs(curve.normal.x) < 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
  const basisU = new Vector3().crossVectors(curve.normal, axis).normalize();
  const basisV = new Vector3().crossVectors(curve.normal, basisU).normalize();
  const u = basisU.clone().applyMatrix3(linear);
  const v = basisV.clone().applyMatrix3(linear);
  const scaleU = u.length();
  const scaleV = v.length();
  if (scaleU < 1e-12 || scaleV < 1e-12) return null;
  const scale = Math.max(scaleU, scaleV, 1);
  if (Math.abs(scaleU - scaleV) > scale * 1e-6 || Math.abs(u.dot(v)) > scaleU * scaleV * 1e-6) return null;

  return {
    center: curve.center.clone().applyMatrix4(matrix),
    normal: curve.normal.clone().applyMatrix3(normalMatrix).normalize(),
    radius: (curve.radius * (scaleU + scaleV)) / 2,
  };
}
