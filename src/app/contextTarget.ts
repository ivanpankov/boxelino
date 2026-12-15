import type { Entities } from '../core/Entities';
import { curveEdges } from '../core/ops/query';
import type { PickResult } from '../render/Picker';
import type { EntitySet } from './EntitySet';

/** What a long-press chose: the ids it would select, by kind. */
export interface ContextTarget {
  edges: number[];
  faces: number[];
  groups: number[];
  instances: number[];
  sections: number[];
}

/**
 * What is under a long-press, as a selection: a face, an edge (the whole curve it belongs to), a
 * group, a component instance or a section plane. Null when the finger is on nothing the Select
 * tool can pick: no menu opens there.
 */
export function contextTarget(pick: PickResult | null, entities: Entities): ContextTarget | null {
  const none: ContextTarget = { edges: [], faces: [], groups: [], instances: [], sections: [] };
  if (!pick) return null;
  if (pick.kind === 'face' && pick.face) return { ...none, faces: [pick.face.id] };
  if (pick.kind === 'edge' && pick.edge) {
    const edges = pick.edge.curveId ? curveEdges(entities, pick.edge.curveId) : [pick.edge];
    return { ...none, edges: edges.map((e) => e.id) };
  }
  if (pick.kind === 'section' && pick.section) return { ...none, sections: [pick.section.id] };
  if (pick.kind === 'node' && pick.node) {
    const { kind, id } = pick.node;
    return kind === 'group' ? { ...none, groups: [id] } : { ...none, instances: [id] };
  }
  return null;
}

/** Whether everything the target names is selected already, so that a long-press keeps the selection it is in. */
export function alreadySelected(target: ContextTarget, selection: EntitySet): boolean {
  return (
    target.edges.every((id) => selection.edges.has(id)) &&
    target.faces.every((id) => selection.faces.has(id)) &&
    target.groups.every((id) => selection.groups.has(id)) &&
    target.instances.every((id) => selection.instances.has(id)) &&
    target.sections.every((id) => selection.sections.has(id))
  );
}
