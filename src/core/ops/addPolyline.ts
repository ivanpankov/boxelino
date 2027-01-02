import type { Vector3 } from 'three';
import type { Curve } from '../Curve';
import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import { addEdge } from './addEdge';
import { fillShape } from './fillShape';

export interface AddPolylineOptions {
  closed: boolean;
  /** Tags every resulting segment with a new `Curve` record, for Circle/Arc/Polygon. */
  curve?: Pick<Curve, 'kind' | 'center' | 'normal' | 'radius'>;
}

export interface AddPolylineResult {
  edges: Edge[];
  faces: Face[];
  curve?: Curve;
}

/**
 * Draws a chain of straight segments: `addEdge` per segment, plus the closing segment when `closed`.
 * A closed shape drawn over edges that were already there gets its face from `fillShape`.
 * When `curve` is given, every resulting segment — including pieces made where a segment crosses
 * existing geometry — is tagged with one new `Curve` record, so the whole polyline selects and erases
 * as one.
 */
export function addPolyline(entities: Entities, points: Vector3[], options: AddPolylineOptions): AddPolylineResult {
  const result: AddPolylineResult = { edges: [], faces: [] };
  if (points.length < 2) return result;

  const pairs: [Vector3, Vector3][] = [];
  for (let i = 0; i + 1 < points.length; i++) pairs.push([points[i]!, points[i + 1]!]);
  if (options.closed) pairs.push([points[points.length - 1]!, points[0]!]);

  for (const [a, b] of pairs) {
    const r = addEdge(entities, a, b);
    result.edges.push(...r.edges);
    result.faces.push(...r.faces);
  }
  if (options.closed) result.faces.push(...fillShape(entities, points));

  if (options.curve) {
    const curve = entities.addCurve(
      options.curve.kind,
      options.curve.center,
      options.curve.normal,
      options.curve.radius,
    );
    for (const e of result.edges) entities.setEdgeCurveId(e, curve.id);
    result.curve = curve;
  }
  return result;
}
