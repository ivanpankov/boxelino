import type { Vector3 } from 'three';
import type { Edge } from './Edge';
import { SmallSet } from './SmallSet';

export class Vertex {
  /** Edges that end at this vertex, in the order they were added. */
  readonly edges = new SmallSet<Edge>();
  /** Where the container's spatial index keeps this vertex. Managed by `SpatialHash` only. */
  hashCell = -1;
  /** Its position in that cell's list. Managed by `SpatialHash` only. */
  hashSlot = 0;

  constructor(
    readonly id: number,
    public position: Vector3,
  ) {}
}
