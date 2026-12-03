import type { Vector3 } from 'three';
import type { Edge } from './Edge';
import type { Face } from './Face';
import type { Vertex } from './Vertex';

/** Level-0 cell size in millimetres. Comfortably bigger than any tolerance, and close to
 * the scale of one piece of furniture, so most queries touch only a handful of cells. */
const CELL_SIZE = 500;
/** Edge and face levels: level L has cells of `CELL_SIZE * 2^L` (500 mm up to about 8 km). */
const LEVELS = 15;

/**
 * Cell keys are numbers (16 bits per axis), not strings, so indexing makes no garbage. An entity
 * whose cell would be further out than that (about ±16 km at level 0) is kept in a short list of
 * outliers that every query returns.
 */
const AXIS_BITS = 16;
const OFFSET = 1 << (AXIS_BITS - 1);
const AXIS = 1 << AXIS_BITS;

/** `hashCell` values that are not a cell. */
export const NOT_INDEXED = -1;
const OUTLIER = -2;

/** A vertex, edge or face: the index stores where it put it on the entity itself (no lookup map). */
interface Indexed {
  /** The cell (and level), `NOT_INDEXED` or an outlier. */
  hashCell: number;
  /** The position in its cell's list. */
  hashSlot: number;
}

function key(x: number, y: number, z: number): number {
  return ((x + OFFSET) * AXIS + (y + OFFSET)) * AXIS + (z + OFFSET);
}

function unkey(k: number, out: [number, number, number]): [number, number, number] {
  out[2] = (k % AXIS) - OFFSET;
  const rest = Math.floor(k / AXIS);
  out[1] = (rest % AXIS) - OFFSET;
  out[0] = Math.floor(rest / AXIS) - OFFSET;
  return out;
}

/** True when a cell coordinate can be keyed. False for NaN, too. */
function inRange(c: number): boolean {
  return c >= -OFFSET && c <= OFFSET - 1;
}

function clampCell(c: number): number {
  return c < -OFFSET ? -OFFSET : c > OFFSET - 1 ? OFFSET - 1 : c;
}

/**
 * Cells are plain lists: an entity knows its slot, so removing it moves the last one into its
 * place. Cheaper to fill and smaller than a set per cell.
 */
function add<T extends Indexed>(map: Map<number, T[]>, k: number, v: T): void {
  const list = map.get(k);
  if (!list) {
    // Most cells hold a few entities: start at the exact size (an empty list grows by many slots at once).
    v.hashSlot = 0;
    map.set(k, [v]);
    return;
  }
  v.hashSlot = list.length;
  list.push(v);
}

function remove<T extends Indexed>(map: Map<number, T[]>, k: number, v: T): void {
  const list = map.get(k);
  if (!list || list[v.hashSlot] !== v) return;
  const last = list.pop()!;
  if (last !== v) {
    list[v.hashSlot] = last;
    last.hashSlot = v.hashSlot;
  }
  if (list.length === 0) map.delete(k);
}

/** An axis-aligned box, as plain numbers. */
interface Box {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
}

/**
 * Points (vertices), each in the one level-0 cell that contains it. A box query visits the
 * cells it overlaps.
 */
class PointGrid<T extends Indexed> {
  private readonly cells = new Map<number, T[]>();
  private readonly outliers = new Set<T>();

  insert(item: T, p: Vector3): void {
    const x = Math.floor(p.x / CELL_SIZE);
    const y = Math.floor(p.y / CELL_SIZE);
    const z = Math.floor(p.z / CELL_SIZE);
    if (inRange(x) && inRange(y) && inRange(z)) {
      const k = key(x, y, z);
      item.hashCell = k;
      add(this.cells, k, item);
    } else {
      item.hashCell = OUTLIER;
      this.outliers.add(item);
    }
  }

  remove(item: T): void {
    const k = item.hashCell;
    if (k === OUTLIER) this.outliers.delete(item);
    else if (k >= 0) remove(this.cells, k, item);
    item.hashCell = NOT_INDEXED;
  }

  query(b: Box, out: Set<T>): Set<T> {
    for (const item of this.outliers) out.add(item);
    if (!this.cells.size) return out;
    const x0 = clampCell(Math.floor(b.x0 / CELL_SIZE));
    const y0 = clampCell(Math.floor(b.y0 / CELL_SIZE));
    const z0 = clampCell(Math.floor(b.z0 / CELL_SIZE));
    const x1 = clampCell(Math.floor(b.x1 / CELL_SIZE));
    const y1 = clampCell(Math.floor(b.y1 / CELL_SIZE));
    const z1 = clampCell(Math.floor(b.z1 / CELL_SIZE));
    collect(this.cells, x0, y0, z0, x1, y1, z1, out);
    return out;
  }

  clear(): void {
    this.cells.clear();
    this.outliers.clear();
  }
}

/**
 * Boxes (edges and faces) in a hierarchical loose grid: each is kept in exactly one cell, on the
 * smallest level whose cells are at least as big as the box, in the cell holding the box's
 * minimum corner. The box then lies within that cell and the next one along each axis, so a
 * query on a level visits its overlapped cells plus one more on the low side.
 *
 * Kept once rather than in every cell it overlaps, an entity costs one set entry whatever its
 * size, which keeps memory and the cost of opening a large file down.
 */
class LooseGrid<T extends Indexed> {
  private readonly levels: Map<number, T[]>[] = Array.from({ length: LEVELS }, () => new Map());
  /** Entities bigger than the top level, or beyond the keyed range. */
  private readonly outliers = new Set<T>();

  insert(item: T, b: Box): void {
    const extent = Math.max(b.x1 - b.x0, b.y1 - b.y0, b.z1 - b.z0);
    let level = 0;
    let size = CELL_SIZE;
    while (level < LEVELS && !(extent <= size)) {
      level++;
      size *= 2;
    }
    if (level < LEVELS) {
      const x = Math.floor(b.x0 / size);
      const y = Math.floor(b.y0 / size);
      const z = Math.floor(b.z0 / size);
      if (inRange(x) && inRange(y) && inRange(z)) {
        const k = key(x, y, z);
        item.hashCell = k * LEVELS + level;
        add(this.levels[level]!, k, item);
        return;
      }
    }
    item.hashCell = OUTLIER;
    this.outliers.add(item);
  }

  remove(item: T): void {
    const cell = item.hashCell;
    if (cell === OUTLIER) this.outliers.delete(item);
    else if (cell >= 0) remove(this.levels[cell % LEVELS]!, Math.floor(cell / LEVELS), item);
    item.hashCell = NOT_INDEXED;
  }

  query(b: Box, out: Set<T>): Set<T> {
    for (const item of this.outliers) out.add(item);
    let size = CELL_SIZE;
    for (let level = 0; level < LEVELS; level++, size *= 2) {
      const cells = this.levels[level]!;
      if (!cells.size) continue;
      const x0 = clampCell(Math.floor(b.x0 / size) - 1);
      const y0 = clampCell(Math.floor(b.y0 / size) - 1);
      const z0 = clampCell(Math.floor(b.z0 / size) - 1);
      const x1 = clampCell(Math.floor(b.x1 / size));
      const y1 = clampCell(Math.floor(b.y1 / size));
      const z1 = clampCell(Math.floor(b.z1 / size));
      collect(cells, x0, y0, z0, x1, y1, z1, out);
    }
    return out;
  }

  /**
   * Entities in the cells whose reach (the cell and the next one along each axis) the plane
   * `normal · p = d` passes through: a superset of the ones it crosses, found by testing cells
   * rather than entities (the cells of a container are far fewer than its faces).
   */
  crossingPlane(normal: Vector3, d: number, out: Set<T>): Set<T> {
    for (const item of this.outliers) out.add(item);
    const c: [number, number, number] = [0, 0, 0];
    const spread = Math.abs(normal.x) + Math.abs(normal.y) + Math.abs(normal.z);
    let size = CELL_SIZE;
    for (let level = 0; level < LEVELS; level++, size *= 2) {
      // The reach of a cell is a cube of side 2·size centred one cell size above its corner.
      const reach = size * spread + 1e-6;
      for (const [k, items] of this.levels[level]!) {
        unkey(k, c);
        const centre = normal.x * (c[0] + 1) * size + normal.y * (c[1] + 1) * size + normal.z * (c[2] + 1) * size;
        if (Math.abs(centre - d) > reach) continue;
        for (const item of items) out.add(item);
      }
    }
    return out;
  }

  clear(): void {
    for (const cells of this.levels) cells.clear();
    this.outliers.clear();
  }
}

/**
 * Adds the contents of the cells from (x0, y0, z0) to (x1, y1, z1). When that range has more
 * cells than the map holds (a query box far bigger than the cells), the map is walked instead.
 */
function collect<T>(
  cells: Map<number, T[]>,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  out: Set<T>,
): void {
  const count = (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1);
  if (count > cells.size) {
    const c: [number, number, number] = [0, 0, 0];
    for (const [k, items] of cells) {
      unkey(k, c);
      if (c[0] < x0 || c[0] > x1 || c[1] < y0 || c[1] > y1 || c[2] < z0 || c[2] > z1) continue;
      for (const item of items) out.add(item);
    }
    return;
  }
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        const items = cells.get(key(x, y, z));
        if (items) for (const item of items) out.add(item);
      }
    }
  }
}

/** Reused query box, so a query allocates only its result set. */
const BOX: Box = { x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0 };

function boxOf(
  min: { x: number; y: number; z: number },
  max: { x: number; y: number; z: number },
  margin: number,
): Box {
  BOX.x0 = min.x - margin;
  BOX.y0 = min.y - margin;
  BOX.z0 = min.z - margin;
  BOX.x1 = max.x + margin;
  BOX.y1 = max.y + margin;
  BOX.z1 = max.z + margin;
  return BOX;
}

function segmentBox(a: Vector3, b: Vector3, margin: number): Box {
  BOX.x0 = Math.min(a.x, b.x) - margin;
  BOX.y0 = Math.min(a.y, b.y) - margin;
  BOX.z0 = Math.min(a.z, b.z) - margin;
  BOX.x1 = Math.max(a.x, b.x) + margin;
  BOX.y1 = Math.max(a.y, b.y) + margin;
  BOX.z1 = Math.max(a.z, b.z) + margin;
  return BOX;
}

function loopBox(points: readonly Vertex[]): Box {
  const p = points[0]!.position;
  let [x0, y0, z0, x1, y1, z1] = [p.x, p.y, p.z, p.x, p.y, p.z];
  for (let i = 1; i < points.length; i++) {
    const q = points[i]!.position;
    if (q.x < x0) x0 = q.x;
    else if (q.x > x1) x1 = q.x;
    if (q.y < y0) y0 = q.y;
    else if (q.y > y1) y1 = q.y;
    if (q.z < z0) z0 = q.z;
    else if (q.z > z1) z1 = q.z;
  }
  BOX.x0 = x0;
  BOX.y0 = y0;
  BOX.z0 = z0;
  BOX.x1 = x1;
  BOX.y1 = y1;
  BOX.z1 = z1;
  return BOX;
}

/**
 * A grid index over vertices and the bounding boxes of edges and faces, so a point or segment query
 * touches only nearby geometry instead of the whole model. Kept up to date by `Entities`: there is no
 * need to rebuild it after an edit. Queries return a superset: callers still check exact distances.
 */
export class SpatialHash {
  private readonly vertexGrid = new PointGrid<Vertex>();
  private readonly edgeGrid = new LooseGrid<Edge>();
  private readonly faceGrid = new LooseGrid<Face>();

  addVertex(v: Vertex): void {
    this.vertexGrid.remove(v);
    this.vertexGrid.insert(v, v.position);
  }

  removeVertex(v: Vertex): void {
    this.vertexGrid.remove(v);
  }

  /** Call after `v.position` changes. Also re-indexes every edge touching it. */
  moveVertex(v: Vertex): void {
    this.addVertex(v);
    for (const e of v.edges) this.addEdge(e);
  }

  addEdge(e: Edge): void {
    this.edgeGrid.remove(e);
    this.edgeGrid.insert(e, segmentBox(e.start.position, e.end.position, 0));
  }

  removeEdge(e: Edge): void {
    this.edgeGrid.remove(e);
  }

  addFace(f: Face): void {
    this.faceGrid.remove(f);
    this.faceGrid.insert(f, loopBox(f.outer));
  }

  removeFace(f: Face): void {
    this.faceGrid.remove(f);
  }

  /** Vertices whose cell is within `margin` of `p`. A superset: still check exact distance. */
  verticesNear(p: Vector3, margin: number): Iterable<Vertex> {
    return this.verticesNearSegment(p, p, margin);
  }

  /** Vertices whose cell is within `margin` of the segment `a`–`b`'s bounding box. */
  verticesNearSegment(a: Vector3, b: Vector3, margin: number): Iterable<Vertex> {
    return this.vertexGrid.query(segmentBox(a, b, margin), new Set());
  }

  /** Edges whose bounding box may be within `margin` of the segment `a`–`b`'s bounding box. */
  edgesNear(a: Vector3, b: Vector3, margin: number): Iterable<Edge> {
    return this.edgeGrid.query(segmentBox(a, b, margin), new Set());
  }

  /** Vertices within `margin` of the box `min`–`max`. */
  verticesInBox(min: Vector3, max: Vector3, margin: number): Iterable<Vertex> {
    return this.vertexGrid.query(boxOf(min, max, margin), new Set());
  }

  /** Faces whose bounding box may be within `margin` of the box `min`–`max`: a superset that
   * also catches a bigger face wholly containing the query box, with none of its own
   * vertices inside it. */
  facesNear(min: Vector3, max: Vector3, margin: number): Iterable<Face> {
    return this.faceGrid.query(boxOf(min, max, margin), new Set());
  }

  /** A superset of the faces the plane `normal · p = d` crosses. */
  facesCrossingPlane(normal: Vector3, d: number): Iterable<Face> {
    return this.faceGrid.crossingPlane(normal, d, new Set());
  }

  clear(): void {
    this.vertexGrid.clear();
    this.edgeGrid.clear();
    this.faceGrid.clear();
  }
}
