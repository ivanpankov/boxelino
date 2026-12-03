import { Box3, Matrix4, Plane, Vector3 } from 'three';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import { isNodeHidden } from '../Group';
import { makeBasis } from '../geometry';
import type { Model } from '../Model';
import { type SectionPlane, clippingPlaneOf } from '../Section';
import { PARALLEL_EPS, PLANE_EPS, POINT_EPS } from '../tolerance';
import { containerBounds } from './query';

export type Segment = [Vector3, Vector3];

/** The name of a new or copied plane: "Section N" with the lowest number its container does not use. */
export function nextSectionName(entities: Entities): string {
  const used = new Set([...entities.sections.values()].map((s) => s.name));
  let n = 1;
  while (used.has(`Section ${n}`)) n++;
  return `Section ${n}`;
}

/**
 * Where the plane crosses the faces of one container: one segment per crossing, in the container's
 * space. Faces are found through the spatial index. A face lying in the plane is not cut.
 */
export function cutSegments(entities: Entities, plane: Pick<SectionPlane, 'origin' | 'normal'>): Segment[] {
  const n = new Vector3(...plane.normal).normalize();
  const d = n.dot(new Vector3(...plane.origin));
  const out: Segment[] = [];
  for (const face of entities.spatialHash.facesCrossingPlane(n, d)) cutFace(face, n, d, out);
  return out;
}

/** Appends the segments where the plane `n · p = d` crosses `face`. */
export function cutFace(face: Face, n: Vector3, d: number, out: Segment[]): void {
  const along = new Vector3().crossVectors(n, face.normal);
  if (along.length() < PARALLEL_EPS) return; // parallel to the plane: lies in it or misses it
  along.normalize();
  const crossings: { t: number; p: Vector3 }[] = [];
  for (const loop of face.loops()) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i]!.position;
      const b = loop[(i + 1) % loop.length]!.position;
      const da = n.dot(a) - d;
      const db = n.dot(b) - d;
      // A vertex on the plane counts as behind it, so a loop always crosses an even number of times.
      if (da > PLANE_EPS === db > PLANE_EPS) continue;
      const p = a.clone().lerp(b, da / (da - db));
      crossings.push({ t: along.dot(p), p });
    }
  }
  crossings.sort((x, y) => x.t - y.t);
  for (let i = 0; i + 1 < crossings.length; i += 2) {
    const p = crossings[i]!.p;
    const q = crossings[i + 1]!.p;
    if (p.distanceTo(q) > POINT_EPS) out.push([p, q]);
  }
}

/** The part of a segment on the kept side of every plane (three's clipping convention), or null. */
export function clipSegment(segment: Segment, planes: readonly Plane[]): Segment | null {
  let [a, b] = segment;
  for (const plane of planes) {
    const da = plane.distanceToPoint(a);
    const db = plane.distanceToPoint(b);
    if (da < -PLANE_EPS && db < -PLANE_EPS) return null;
    if (da < -PLANE_EPS) a = a.clone().lerp(b, da / (da - db));
    else if (db < -PLANE_EPS) b = b.clone().lerp(a, db / (db - da));
  }
  return a.distanceTo(b) > POINT_EPS ? [a, b] : null;
}

/** True when `p` is cut away by any of the planes (three's clipping convention). */
export function clippedBy(planes: readonly Plane[], p: Vector3): boolean {
  for (const plane of planes) if (plane.distanceToPoint(p) < -PLANE_EPS) return true;
  return false;
}

/**
 * The active section planes that cut a container: the active plane of each container on the
 * path from the root down to it, itself included, as clipping planes in world space.
 */
export function clipPlanesAlong(model: Model, path: readonly number[]): Plane[] {
  const out: Plane[] = [];
  let container: Entities | null = model.root;
  const matrix = new Matrix4();
  const add = (entities: Entities) => {
    const active = entities.activeSection;
    if (active) out.push(clippingPlaneOf(active).applyMatrix4(matrix));
  };
  add(container);
  for (const id of path) {
    const next = childOf(model, container, id);
    if (!next) break;
    matrix.multiply(next.transform);
    container = next.entities;
    add(container);
  }
  return out;
}

/**
 * Every cut segment in the model, in world space: for every visible container, its faces cut
 * by each plane that applies to it, trimmed by the other planes that apply.
 */
export function sectionCuts(model: Model): Segment[] {
  const out: Segment[] = [];
  const walk = (entities: Entities, matrix: Matrix4, inherited: Plane[], depth: number) => {
    const own = entities.activeSection;
    const planes = own ? [...inherited, clippingPlaneOf(own).applyMatrix4(matrix)] : inherited;
    if (planes.length) {
      const inverse = matrix.clone().invert();
      for (const [i, plane] of planes.entries()) {
        const local = plane.clone().applyMatrix4(inverse);
        const origin = local.coplanarPoint(new Vector3());
        const normal = local.normal.clone().negate();
        const others = planes.filter((_, k) => k !== i);
        for (const segment of cutSegments(entities, { origin: origin.toArray(), normal: normal.toArray() })) {
          const world: Segment = [segment[0].applyMatrix4(matrix), segment[1].applyMatrix4(matrix)];
          const kept = clipSegment(world, others);
          if (kept) out.push(kept);
        }
      }
    }
    if (depth >= 32) return;
    const registry = entities.registry;
    for (const group of entities.groups.values()) {
      if (!isNodeHidden(registry, group))
        walk(group.entities, matrix.clone().multiply(group.transform), planes, depth + 1);
    }
    for (const instance of entities.instances.values()) {
      const definition = registry.definitions.get(instance.definition);
      if (definition && !isNodeHidden(registry, instance))
        walk(definition.entities, matrix.clone().multiply(instance.transform), planes, depth + 1);
    }
  };
  walk(model.root, new Matrix4(), [], 0);
  return out;
}

/** Smallest half-size (mm) of the drawn plane rectangle, for an empty container. */
const MIN_HALF = 1000;

/**
 * The four corners of the rectangle that shows a section plane, in its container's space:
 * the container's bounds seen on the plane, with a margin, centred on the plane's origin.
 */
export function sectionRectangle(entities: Entities, section: Pick<SectionPlane, 'origin' | 'normal'>): Vector3[] {
  const origin = new Vector3(...section.origin);
  const basis = makeBasis(new Vector3(...section.normal).normalize(), origin);
  const box: Box3 | null = containerBounds(entities);
  let halfU = MIN_HALF;
  let halfV = MIN_HALF;
  if (box) {
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) {
          const delta = new Vector3(x, y, z).sub(origin);
          halfU = Math.max(halfU, Math.abs(delta.dot(basis.u)) * 1.1);
          halfV = Math.max(halfV, Math.abs(delta.dot(basis.v)) * 1.1);
        }
      }
    }
  }
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([su, sv]) =>
    origin
      .clone()
      .addScaledVector(basis.u, su! * halfU)
      .addScaledVector(basis.v, sv! * halfV),
  );
}

function childOf(model: Model, container: Entities, id: number): { entities: Entities; transform: Matrix4 } | null {
  const group = container.groups.get(id);
  if (group) return { entities: group.entities, transform: group.transform };
  const instance = container.instances.get(id);
  const definition = instance && model.registry.definitions.get(instance.definition);
  return instance && definition ? { entities: definition.entities, transform: instance.transform } : null;
}
