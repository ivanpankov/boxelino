import { Vector3 } from 'three';
import type { Face } from './Face';
import { SmallSet } from './SmallSet';
import type { Vertex } from './Vertex';

export class Edge {
  /** Faces that have this edge on one of their loops. Non-manifold: any number. */
  readonly faces = new SmallSet<Face>();
  soft = false;
  hidden = false;
  /** Links the segments of a circle or arc, so they select as one. */
  curveId?: string;
  /** Where the container's spatial index keeps this edge. Managed by `SpatialHash` only. */
  hashCell = -1;
  /** Its position in that cell's list. Managed by `SpatialHash` only. */
  hashSlot = 0;

  constructor(
    readonly id: number,
    readonly start: Vertex,
    readonly end: Vertex,
  ) {}

  /** Drawn, picked and selectable. */
  get visible(): boolean {
    return !this.soft && !this.hidden;
  }

  other(v: Vertex): Vertex {
    return v === this.start ? this.end : this.start;
  }

  has(v: Vertex): boolean {
    return v === this.start || v === this.end;
  }

  length(): number {
    return this.start.position.distanceTo(this.end.position);
  }

  /** Unit vector pointing away from `from`. */
  directionFrom(from: Vertex, out = new Vector3()): Vector3 {
    return out.subVectors(this.other(from).position, from.position).normalize();
  }
}
