import { Vector3 } from 'three';
import type { Vertex } from './Vertex';

/**
 * A planar face. `outer` is ordered counter-clockwise about `normal`; `inner` loops
 * are holes, ordered clockwise. Loops are vertex lists, closed implicitly.
 */
export class Face {
  frontMaterial?: string;
  backMaterial?: string;
  /** Where the container's spatial index keeps this face. Managed by `SpatialHash` only. */
  hashCell = -1;
  /** Its position in that cell's list. Managed by `SpatialHash` only. */
  hashSlot = 0;

  constructor(
    readonly id: number,
    public outer: Vertex[],
    public inner: Vertex[][],
    public normal: Vector3,
  ) {}

  /** Plane constant: `normal · p = d` for every point `p` on the face. */
  get d(): number {
    return this.normal.dot(this.outer[0]!.position);
  }

  loops(): Vertex[][] {
    return [this.outer, ...this.inner];
  }

  /** The face's own vertices, with no duplicates. */
  vertexSet(): Set<Vertex> {
    const s = new Set<Vertex>();
    for (const loop of this.loops()) for (const v of loop) s.add(v);
    return s;
  }
}
