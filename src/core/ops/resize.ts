import { Matrix4, Vector3 } from 'three';
import type { Anchor } from '../Annotation';
import type { Entities } from '../Entities';
import { transformVertices } from './transform';

/**
 * Scales everything in a container uniformly about its origin: geometry, guides, the positions and
 * sizes of groups and instances (through their transforms, so a shared component is never edited),
 * and dimensions and text notes.
 */
export function resizeContainer(entities: Entities, factor: number): void {
  const scale = new Matrix4().makeScale(factor, factor, factor);
  const point = (p: readonly number[]) =>
    new Vector3(p[0], p[1], p[2]).multiplyScalar(factor).toArray() as [number, number, number];
  const anchor = (a: Anchor): Anchor => (a.kind === 'point' ? { kind: 'point', position: point(a.position) } : a);

  transformVertices(entities, entities.vertices.values(), scale);
  for (const guide of [...entities.guides.values()]) {
    entities.removeGuide(guide.id);
    if (guide.kind === 'line') entities.addGuideLine(guide.origin.clone().multiplyScalar(factor), guide.dir, guide.id);
    else
      entities.addGuidePoint(
        guide.position.clone().multiplyScalar(factor),
        guide.from?.clone().multiplyScalar(factor),
        guide.id,
      );
  }
  for (const group of [...entities.groups.values()])
    entities.updateGroup(group.id, { transform: scale.clone().multiply(group.transform) });
  for (const instance of [...entities.instances.values()])
    entities.updateInstance(instance.id, { transform: scale.clone().multiply(instance.transform) });
  for (const dimension of [...entities.dimensions.values()]) {
    entities.updateDimension(dimension.id, {
      a: anchor(dimension.a),
      b: anchor(dimension.b),
      offset: point(dimension.offset),
    });
  }
  for (const note of [...entities.notes.values()]) {
    entities.updateNote(note.id, {
      position: point(note.position),
      ...(note.anchor && { anchor: anchor(note.anchor) }),
    });
  }
}
