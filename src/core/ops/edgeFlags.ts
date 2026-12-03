import type { Edge } from '../Edge';
import type { Entities } from '../Entities';

/** Hides or softens edges. Soft and hidden edges are neither drawn nor picked. */
export function setEdgeFlags(
  entities: Entities,
  edges: Iterable<Edge>,
  flags: { hidden?: boolean; soft?: boolean },
): void {
  for (const e of edges) {
    entities.setEdgeFlags(e, flags.soft ?? e.soft, flags.hidden ?? e.hidden);
  }
}
