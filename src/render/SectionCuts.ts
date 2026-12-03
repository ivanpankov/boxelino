import { Group, Matrix4, type Plane, Vector3 } from 'three';
import type { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import type { ChangeSet, Entities } from '../core/Entities';
import type { Face } from '../core/Face';
import { isNodeHidden } from '../core/Group';
import type { Model } from '../core/Model';
import { type Segment, clipSegment, cutFace } from '../core/ops/section';
import { clippingPlaneOf } from '../core/Section';
import { thickSegments } from './thickLines';

/** Faces per chunk of cut lines, as for the face and edge buffers. */
const CHUNK_SIZE = 5_000;
const chunkOf = (id: number) => Math.floor(id / CHUNK_SIZE);

interface Chunk {
  /** World-space segments of each crossing face, flat `[x, y, z, x, y, z, …]`. */
  perFace: Map<number, number[]>;
  lines: LineSegments2 | null;
}

/** One drawn container that section planes cut: one per path, so instances of a definition each have their own. */
interface Entry {
  entities: Entities;
  /** Container space to world. */
  matrix: Matrix4;
  /** The planes that cut it, in world space (three's clipping convention: the normal points to the kept side). */
  planes: Plane[];
  /** The same planes in the container's space, as `n · p = d` with `n` towards the cut-away side. */
  local: { n: Vector3; d: number }[];
  chunks: Map<number, Chunk>;
}

/**
 * The thick lines where active section planes cut faces, kept per container and per chunk of face
 * ids, so a local edit recomputes only the faces it touched and redraws only their chunk. A plane
 * change or a change to the tree rebuilds everything.
 */
export class SectionCuts {
  readonly object = new Group();
  private entries: Entry[] = [];

  constructor(private readonly material: LineMaterial) {}

  /** True when some container is cut, so geometry edits need `update`. */
  get active(): boolean {
    return this.entries.length > 0;
  }

  /** Every cut segment drawn, in world space, flat. */
  positions(): number[] {
    const out: number[] = [];
    for (const entry of this.entries)
      for (const chunk of entry.chunks.values()) for (const p of chunk.perFace.values()) for (const v of p) out.push(v);
    return out;
  }

  clear(): void {
    for (const entry of this.entries) for (const chunk of entry.chunks.values()) this.dropLines(chunk);
    this.entries = [];
  }

  /** Recomputes everything: after a section plane, a transform, the tree or the style changed. */
  rebuild(model: Model, show: boolean): void {
    this.clear();
    if (!show) return;
    const walk = (entities: Entities, matrix: Matrix4, inherited: Plane[], depth: number) => {
      const own = entities.activeSection;
      const planes = own ? [...inherited, clippingPlaneOf(own).applyMatrix4(matrix)] : inherited;
      if (planes.length) this.addEntry(entities, matrix, planes);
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
  }

  /** Follows a geometry edit in one container: only its changed faces are cut again. */
  update(changes: ChangeSet): void {
    const container = changes.container;
    if (!container) return;
    const faceIds = new Set([...changes.added.faces, ...changes.modified.faces, ...changes.removed.faces]);
    if (!faceIds.size) return;
    for (const entry of this.entries) {
      if (entry.entities !== container) continue;
      const dirty = new Set<number>();
      for (const id of faceIds) {
        const chunkId = chunkOf(id);
        const face = container.faces.get(id);
        const segments = face ? this.cut(entry, face) : null;
        let chunk = entry.chunks.get(chunkId);
        if (segments) {
          if (!chunk) entry.chunks.set(chunkId, (chunk = { perFace: new Map(), lines: null }));
          chunk.perFace.set(id, segments);
        } else if (chunk) {
          chunk.perFace.delete(id);
        }
        if (chunk) dirty.add(chunkId);
      }
      for (const chunkId of dirty) this.draw(entry, chunkId);
    }
  }

  private addEntry(entities: Entities, matrix: Matrix4, planes: Plane[]): void {
    const inverse = matrix.clone().invert();
    const local = planes.map((p) => {
      const q = p.clone().applyMatrix4(inverse);
      return { n: q.normal.clone().negate(), d: q.constant };
    });
    const entry: Entry = { entities, matrix, planes, local, chunks: new Map() };
    this.entries.push(entry);
    // Only the faces in the cells each plane passes through can cross it.
    const candidates = new Set<Face>();
    for (const { n, d } of local)
      for (const face of entities.spatialHash.facesCrossingPlane(n, d)) candidates.add(face);
    for (const face of candidates) {
      const segments = this.cut(entry, face);
      if (!segments) continue;
      const chunkId = chunkOf(face.id);
      let chunk = entry.chunks.get(chunkId);
      if (!chunk) entry.chunks.set(chunkId, (chunk = { perFace: new Map(), lines: null }));
      chunk.perFace.set(face.id, segments);
    }
    for (const chunkId of entry.chunks.keys()) this.draw(entry, chunkId);
  }

  /** A face's cut segments in world space, each trimmed by the other planes; null when it is not cut. */
  private cut(entry: Entry, face: Face): number[] | null {
    const out: number[] = [];
    const segments: Segment[] = [];
    entry.local.forEach(({ n, d }, i) => {
      segments.length = 0;
      cutFace(face, n, d, segments);
      const others = entry.planes.length > 1 ? entry.planes.filter((_, k) => k !== i) : [];
      for (const [a, b] of segments) {
        const world: Segment = [a.applyMatrix4(entry.matrix), b.applyMatrix4(entry.matrix)];
        const kept = others.length ? clipSegment(world, others) : world;
        if (kept) out.push(kept[0].x, kept[0].y, kept[0].z, kept[1].x, kept[1].y, kept[1].z);
      }
    });
    return out.length ? out : null;
  }

  private draw(entry: Entry, chunkId: number): void {
    const chunk = entry.chunks.get(chunkId);
    if (!chunk) return;
    this.dropLines(chunk);
    if (!chunk.perFace.size) {
      entry.chunks.delete(chunkId);
      return;
    }
    const positions: number[] = [];
    for (const p of chunk.perFace.values()) for (const v of p) positions.push(v);
    chunk.lines = thickSegments(positions, this.material);
    chunk.lines.renderOrder = 3;
    this.object.add(chunk.lines);
  }

  private dropLines(chunk: Chunk): void {
    if (!chunk.lines) return;
    this.object.remove(chunk.lines);
    chunk.lines.geometry.dispose();
    chunk.lines = null;
  }
}
