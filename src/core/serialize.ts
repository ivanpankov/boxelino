import { Vector3 } from 'three';
import { type Dimension, type TextNote, cloneDimension, cloneNote } from './Annotation';
import type { Curve } from './Curve';
import { Entities } from './Entities';
import { matrixFromArray, matrixToArray, type Tag } from './Group';
import type { Material } from './Material';
import type { Model } from './Model';
import { type SectionPlane, cloneSection } from './Section';
import type { Vertex } from './Vertex';
import { type Scene, cloneScene } from './Scene';

/** Plain-data copy of an `Entities` container: the unit of undo/redo and of file saving. */
export interface EntitiesSnapshot {
  vertices: [id: number, x: number, y: number, z: number][];
  edges: { id: number; a: number; b: number; soft?: true; hidden?: true; curve?: string }[];
  faces: {
    id: number;
    outer: number[];
    inner: number[][];
    normal: [number, number, number];
    front?: string;
    back?: string;
  }[];
  curves: {
    id: string;
    kind: Curve['kind'];
    center: [number, number, number];
    normal: [number, number, number];
    radius: number;
  }[];
  dimensions?: Dimension[];
  groups?: {
    id: number;
    name: string;
    tag?: number;
    material?: string;
    hidden?: true;
    locked?: true;
    transform: number[];
    contents: EntitiesSnapshot;
  }[];
  instances?: {
    id: number;
    definition: number;
    name: string;
    tag?: number;
    material?: string;
    hidden?: true;
    locked?: true;
    transform: number[];
  }[];
  notes?: TextNote[];
  sections?: SectionPlane[];
  guides?: (
    | { id: number; kind: 'line'; origin: [number, number, number]; dir: [number, number, number] }
    | { id: number; kind: 'point'; position: [number, number, number]; from?: [number, number, number] }
  )[];
}

export function snapshot(e: Entities): EntitiesSnapshot {
  return {
    vertices: [...e.vertices.values()].map((v) => [v.id, v.position.x, v.position.y, v.position.z]),
    edges: [...e.edges.values()].map((x) => ({
      id: x.id,
      a: x.start.id,
      b: x.end.id,
      ...(x.soft && { soft: true as const }),
      ...(x.hidden && { hidden: true as const }),
      ...(x.curveId && { curve: x.curveId }),
    })),
    faces: [...e.faces.values()].map((f) => ({
      id: f.id,
      outer: f.outer.map((v) => v.id),
      inner: f.inner.map((l) => l.map((v) => v.id)),
      normal: [f.normal.x, f.normal.y, f.normal.z],
      ...(f.frontMaterial && { front: f.frontMaterial }),
      ...(f.backMaterial && { back: f.backMaterial }),
    })),
    curves: [...e.curves.values()].map((c) => ({
      id: c.id,
      kind: c.kind,
      center: [c.center.x, c.center.y, c.center.z],
      normal: [c.normal.x, c.normal.y, c.normal.z],
      radius: c.radius,
    })),
    dimensions: [...e.dimensions.values()].map(cloneDimension),
    notes: [...e.notes.values()].map(cloneNote),
    ...(e.sections.size && { sections: [...e.sections.values()].map(cloneSection) }),
    groups: [...e.groups.values()].map((g) => ({
      id: g.id,
      name: g.name,
      ...(g.tag !== undefined && { tag: g.tag }),
      ...(g.material !== undefined && { material: g.material }),
      ...(g.hidden && { hidden: true as const }),
      ...(g.locked && { locked: true as const }),
      transform: matrixToArray(g.transform),
      contents: snapshot(g.entities),
    })),
    instances: [...e.instances.values()].map((i) => ({
      id: i.id,
      definition: i.definition,
      name: i.name,
      ...(i.tag !== undefined && { tag: i.tag }),
      ...(i.material !== undefined && { material: i.material }),
      ...(i.hidden && { hidden: true as const }),
      ...(i.locked && { locked: true as const }),
      transform: matrixToArray(i.transform),
    })),
    guides: [...e.guides.values()].map((g) =>
      g.kind === 'line'
        ? { id: g.id, kind: 'line' as const, origin: g.origin.toArray(), dir: g.dir.toArray() }
        : {
            id: g.id,
            kind: 'point' as const,
            position: g.position.toArray(),
            ...(g.from && { from: g.from.toArray() }),
          },
    ),
  };
}

/** Replaces the container's contents in place and marks it as reset. */
export function restore(e: Entities, s: EntitiesSnapshot): void {
  e.load(() => restoreContents(e, s));
}

/** Scratch vectors: `addVertex` and `addFace` copy what they are given. */
const POINT = new Vector3();
const NORMAL = new Vector3();

function restoreContents(e: Entities, s: EntitiesSnapshot): void {
  e.clear();
  const vertices = e.vertices;
  // Plain index loops: a large file has hundreds of thousands of rows.
  const vs = s.vertices;
  for (let i = 0; i < vs.length; i++) {
    const row = vs[i]!;
    e.addVertex(POINT.set(row[1], row[2], row[3]), row[0]);
  }
  const es = s.edges;
  for (let i = 0; i < es.length; i++) {
    const x = es[i]!;
    const edge = e.addEdge(vertices.get(x.a)!, vertices.get(x.b)!, x.id);
    if (x.soft) edge.soft = true;
    if (x.hidden) edge.hidden = true;
    if (x.curve) edge.curveId = x.curve;
  }
  const loop = (ids: number[]) => {
    const out = new Array<Vertex>(ids.length);
    for (let i = 0; i < ids.length; i++) out[i] = vertices.get(ids[i]!)!;
    return out;
  };
  const fs = s.faces;
  for (let i = 0; i < fs.length; i++) {
    const f = fs[i]!;
    const face = e.addFace(
      loop(f.outer),
      f.inner.length ? f.inner.map(loop) : [],
      NORMAL.set(f.normal[0], f.normal[1], f.normal[2]),
      f.id,
    );
    if (f.front) face.frontMaterial = f.front;
    if (f.back) face.backMaterial = f.back;
  }
  for (const c of s.curves ?? [])
    e.addCurve(c.kind, new Vector3(...c.center), new Vector3(...c.normal), c.radius, c.id);
  for (const g of s.guides ?? []) {
    if (g.kind === 'line') e.addGuideLine(new Vector3(...g.origin), new Vector3(...g.dir), g.id);
    else e.addGuidePoint(new Vector3(...g.position), g.from && new Vector3(...g.from), g.id);
  }
  for (const d of s.dimensions ?? []) e.addDimension(d.a, d.b, d.offset, d.text, d.id);
  for (const n of s.notes ?? []) e.addNote(n.anchor, n.position, n.text, n.id);
  for (const x of s.sections ?? []) e.addSection(x.origin, x.normal, x.name, x.active, x.id, x.hidden);
  for (const g of s.groups ?? []) {
    const group = e.addGroup(matrixFromArray(g.transform), g.name, new Entities(e.registry), g.id);
    group.tag = g.tag;
    group.material = g.material;
    group.hidden = g.hidden ?? false;
    group.locked = g.locked ?? false;
    restore(group.entities, g.contents);
  }
  for (const i of s.instances ?? []) {
    const instance = e.addInstance(i.definition, matrixFromArray(i.transform), i.name, i.id);
    instance.tag = i.tag;
    instance.material = i.material;
    instance.hidden = i.hidden ?? false;
    instance.locked = i.locked ?? false;
  }
}

/** A whole document: the root container, component definitions and tags. */
export interface ModelSnapshot {
  root: EntitiesSnapshot;
  definitions: { id: number; name: string; contents: EntitiesSnapshot }[];
  tags: Tag[];
  materials: Material[];
  /** Saved views, in tab order. Missing in older files: none. */
  scenes?: Scene[];
}

export function snapshotModel(model: Model): ModelSnapshot {
  return {
    root: snapshot(model.root),
    definitions: [...model.registry.definitions.values()].map((d) => ({
      id: d.id,
      name: d.name,
      contents: snapshot(d.entities),
    })),
    tags: [...model.registry.tags.values()].map((t) => ({ ...t })),
    materials: [...model.registry.materials.values()].map((m) => structuredClone(m)),
    scenes: model.registry.scenes.map(cloneScene),
  };
}

/** Replaces the whole document. The edit context returns to the root. */
export function restoreModel(model: Model, s: ModelSnapshot): void {
  restoreRegistry(model, s);
  for (const d of s.definitions) {
    const entities = new Entities(model.registry);
    restore(entities, d.contents);
    model.registry.definitions.set(d.id, { id: d.id, name: d.name, entities });
    model.registry.nextId = Math.max(model.registry.nextId, d.id + 1);
  }
  restore(model.root, s.root);
}

/**
 * The registry part of `restoreModel`: materials, tags and scenes with their id counters, and no
 * component definitions yet. Reading a file builds the containers itself and then uses this.
 */
export function restoreRegistry(model: Model, s: Pick<ModelSnapshot, 'materials' | 'tags' | 'scenes'>): void {
  model.setContext([]);
  const registry = model.registry;
  registry.definitions.clear();
  registry.tags.clear();
  registry.nextId = 1;
  registry.materials.clear();
  registry.nextMaterial = 1;
  for (const m of s.materials ?? []) {
    registry.materials.set(m.id, structuredClone(m));
    const n = /^m(\d+)$/.exec(m.id);
    if (n) registry.nextMaterial = Math.max(registry.nextMaterial, Number(n[1]) + 1);
  }
  for (const t of s.tags) registry.tags.set(t.id, { ...t });
  registry.scenes = (s.scenes ?? []).map(cloneScene);
  for (const scene of registry.scenes) registry.nextId = Math.max(registry.nextId, scene.id + 1);
}
