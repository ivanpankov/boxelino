import type { Entities } from '../Entities';
import type { Face } from '../Face';

export type Side = 'front' | 'back';

export function materialOf(face: Face, side: Side): string | undefined {
  return side === 'front' ? face.frontMaterial : face.backMaterial;
}

/**
 * Paints one side of each face with a material, or clears it when `materialId` is
 * undefined. The other side is left alone. Returns how many faces changed.
 */
export function paintFaces(
  entities: Entities,
  faces: Iterable<Face>,
  materialId: string | undefined,
  side: Side,
): number {
  let changed = 0;
  for (const face of faces) {
    if (entities.faces.get(face.id) !== face || materialOf(face, side) === materialId) continue;
    entities.setFaceMaterials(
      face,
      side === 'front' ? materialId : face.frontMaterial,
      side === 'back' ? materialId : face.backMaterial,
    );
    changed++;
  }
  return changed;
}

/** Every face reachable from `face` through shared edges, `face` included. */
export function connectedFaces(face: Face): Set<Face> {
  const seen = new Set<Face>([face]);
  const stack = [face];
  while (stack.length) {
    const current = stack.pop()!;
    for (const loop of current.loops()) {
      for (let i = 0; i < loop.length; i++) {
        const a = loop[i]!;
        const b = loop[(i + 1) % loop.length]!;
        for (const edge of a.edges) {
          if (!edge.has(b)) continue;
          for (const next of edge.faces) {
            if (!seen.has(next)) {
              seen.add(next);
              stack.push(next);
            }
          }
        }
      }
    }
  }
  return seen;
}

/** The faces connected to `face` whose `side` has the same material as `face`'s (Paint Bucket + Ctrl). */
export function connectedSameMaterial(face: Face, side: Side): Face[] {
  const wanted = materialOf(face, side);
  return [...connectedFaces(face)].filter((f) => materialOf(f, side) === wanted);
}

/**
 * Replaces material `from` with `to` on the faces of `entities` (both sides), and on its
 * groups and instances. With `scope`, only those faces change (and no groups or instances).
 * Returns how many things changed.
 */
export function replaceMaterial(
  entities: Entities,
  from: string | undefined,
  to: string | undefined,
  scope?: Iterable<Face>,
): number {
  if (from === to) return 0;
  let changed = 0;
  for (const face of [...(scope ?? entities.faces.values())]) {
    if (entities.faces.get(face.id) !== face) continue;
    const front = face.frontMaterial === from ? to : face.frontMaterial;
    const back = face.backMaterial === from ? to : face.backMaterial;
    if (front === face.frontMaterial && back === face.backMaterial) continue;
    entities.setFaceMaterials(face, front, back);
    changed++;
  }
  if (!scope) {
    for (const g of [...entities.groups.values()]) {
      if (g.material === from) {
        entities.updateGroup(g.id, { material: to });
        changed++;
      }
    }
    for (const i of [...entities.instances.values()]) {
      if (i.material === from) {
        entities.updateInstance(i.id, { material: to });
        changed++;
      }
    }
  }
  return changed;
}

/**
 * Paints group `id` of `entities` with `materialId` (or removes its paint when undefined) and removes
 * the paint of everything inside it, so all of it shows that material: both sides of every face, the
 * material of every group inside it at any depth, and the own material of every component instance
 * inside it. The faces of a component's definition are left alone, since every instance shares them.
 * Returns how many things changed.
 */
export function repaintGroup(entities: Entities, id: number, materialId: string | undefined): number {
  const group = entities.groups.get(id);
  if (!group) return 0;
  let changed = 0;
  if (group.material !== materialId) {
    entities.updateGroup(id, { material: materialId });
    changed++;
  }
  const inside = group.entities;
  for (const face of [...inside.faces.values()]) {
    if (face.frontMaterial === undefined && face.backMaterial === undefined) continue;
    inside.setFaceMaterials(face, undefined, undefined);
    changed++;
  }
  for (const nested of [...inside.groups.keys()]) changed += repaintGroup(inside, nested, undefined);
  for (const instance of [...inside.instances.values()]) {
    if (instance.material === undefined) continue;
    inside.updateInstance(instance.id, { material: undefined });
    changed++;
  }
  return changed;
}
