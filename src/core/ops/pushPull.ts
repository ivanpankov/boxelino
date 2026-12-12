import { Matrix4, Vector3 } from 'three';
import type { Curve } from '../Curve';
import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import { loopTo2D, makeBasis, pointInPolygon, samePlane, to2D } from '../geometry';
import { POINT_EPS } from '../tolerance';
import type { Vertex } from '../Vertex';
import { addEdge, findVertexAt } from './addEdge';
import { eraseEdges } from './erase';
import { findFaces } from './findFaces';
import { ensureLoopEdges, expandLoop, isSubdivided, sameFaceLoops } from './insertGeometry';
import { refitPlane } from './refitPlane';
import { reverseFace } from './reverseFace';
import { insertVertexInEdge } from './splitEdge';
import { transformVertices } from './transform';
import { triangulate } from './triangulate';
import { trimSpurs } from './trimSpurs';

export interface PushPullOptions {
  /** Ctrl, "new starting face": keep the pushed face and build a new one at the distance. */
  keepOriginal?: boolean;
}

interface Side {
  a: Vertex;
  b: Vertex;
  edge: Edge | undefined;
  /** No face other than the pushed one. */
  free: boolean;
  /** Its only neighbour is perpendicular to the push, so it slides along it. */
  slides: boolean;
  curveId: string | undefined;
}

/** A neighbour this close to perpendicular to the push direction is extended instead of getting a side face. */
const PERPENDICULAR = 1e-6;
/** Normals this close to opposite count as facing each other. */
const OPPOSITE = 1 - 1e-6;

/**
 * Push/Pull. Extrudes `face` by `distance` along its normal and returns the faces it created or
 * moved.
 *
 * - A **sheet** (no boundary edge has another face) stays as one end of a new solid; the cap and
 *   side faces point outward whatever the sign of the distance.
 * - Otherwise the face **moves**. A boundary edge whose only neighbour is perpendicular to the
 *   push slides along that neighbour, which grows or shrinks (rule 4b). A vertex slides when all
 *   its boundary edges do; any other vertex is duplicated, so the edges that do not slide get side
 *   faces. When every vertex slides, the face itself moves.
 * - A push that lands on an opposite face of the same solid cuts through it (rule 4b), and a face
 *   pushed flush with a coplanar face merges with it (rule 4c).
 * - A push into a solid past that opposite face cuts through it the same way, and the rest of the
 *   distance becomes a block of the face's outline beyond it, in a new group: joined to the body,
 *   the block would touch it only along the outline.
 *
 * New edges go through the sticky `addEdge`, so an extrusion merges with geometry it touches.
 */
export function pushPull(entities: Entities, face: Face, distance: number, options: PushPullOptions = {}): Face[] {
  if (Math.abs(distance) < POINT_EPS || !entities.faces.has(face.id)) return [];
  const limit = distance < 0 && !isSheet(entities, face) ? maxPushDistance(face, -1) : Infinity;
  if (-distance <= limit + POINT_EPS) return pushFace(entities, face, distance, options);
  const block = blockBase(entities, face, limit);
  const created = pushFace(entities, face, -limit, options);
  buildBlock(entities, block, -distance - limit);
  return created;
}

/** The push itself, up to the first opposite face at most. */
function pushFace(entities: Entities, face: Face, distance: number, { keepOriginal = false }: PushPullOptions): Face[] {

  const n = face.normal.clone().normalize();
  const offset = n.clone().multiplyScalar(distance);
  const sign = Math.sign(distance);
  const loops = face.loops().map((loop) => [...loop]);
  // What each boundary edge is before anything changes (edges are split and replaced below).
  const sides: Side[] = loops.flatMap(loopPairs).map(([a, b]) => {
    const edge = entities.edgeBetween(a, b);
    const others = edge ? [...edge.faces].filter((f) => f !== face) : [];
    return { a, b, edge, free: others.length === 0, slides: false, curveId: edge?.curveId };
  });
  const sheet = sides.every((s) => s.free);
  const front = face.frontMaterial;
  const back = face.backMaterial;

  // Which boundary edges slide along a perpendicular neighbour, and which vertices follow them.
  if (!sheet && !keepOriginal) {
    for (const s of sides) {
      const others = s.edge ? [...s.edge.faces].filter((f) => f !== face) : [];
      s.slides = others.length === 1 && Math.abs(others[0]!.normal.dot(n)) < PERPENDICULAR;
    }
  }
  const sliding = new Set<Vertex>(loops.flat());
  for (const s of sides) if (!s.slides) [s.a, s.b].forEach((v) => sliding.delete(v));
  const allSlide = sliding.size === new Set(loops.flat()).size;

  // A push into a solid that reaches a parallel face of the same solid facing away cuts through it.
  if (allSlide) return moveFace(entities, face, offset, oppositeFaceAt(face, n, face.d + distance));
  const opposite = sheet ? null : oppositeFaceAt(face, n, face.d + distance);

  if (sheet) {
    if (distance > 0) reverseFace(entities, face); // the base faces away from the solid
  } else if (!keepOriginal) {
    entities.removeFace(face);
  }

  // The vertex each boundary vertex moves to: itself when it slides, else a new (or existing) one.
  const top = new Map<Vertex, Vertex>();
  for (const v of new Set(loops.flat())) {
    if (sliding.has(v)) top.set(v, v);
    else {
      const p = v.position.clone().add(offset);
      top.set(v, findVertexAt(entities, p) ?? entities.addVertex(p));
    }
  }

  // A sliding edge with a duplicated end: put the duplicate into the neighbour's loop, so the
  // neighbour extends up to it.
  for (const { a, b, edge, slides } of sides) {
    if (!edge || !slides || (sliding.has(a) && sliding.has(b))) continue;
    let rest = edge;
    if (!sliding.has(a)) {
      insertVertexInEdge(entities, rest, top.get(a)!);
      plainEdge(entities, entities.edgeBetween(a, top.get(a)!));
      rest = entities.edgeBetween(top.get(a)!, b)!;
    }
    if (!sliding.has(b)) {
      insertVertexInEdge(entities, rest, top.get(b)!);
      plainEdge(entities, entities.edgeBetween(top.get(b)!, b));
    }
  }

  if (sliding.size) transformVertices(entities, sliding, new Matrix4().makeTranslation(offset.x, offset.y, offset.z));
  const at = (v: Vertex) => current(entities, top.get(v)!);

  const facesBefore = new Set(entities.faces.keys());

  // New edges, through the sticky kernel: a side edge from every duplicated vertex, and the cap.
  // Side edges between two segments of one curve are soft, so a cylinder looks round.
  const curveAt = new Map<Vertex, (string | undefined)[]>();
  for (const s of sides) for (const v of [s.a, s.b]) curveAt.set(v, [...(curveAt.get(v) ?? []), s.curveId]);
  for (const v of new Set(loops.flat())) {
    if (sliding.has(v)) continue;
    const sideEdges = addEdge(entities, v.position, at(v).position).edges;
    const [c1, c2] = curveAt.get(v) ?? [];
    if (c1 && c1 === c2) for (const e of sideEdges) entities.setEdgeFlags(e, true, e.hidden);
  }
  const curveCopies = new Map<string, string>();
  for (const { a, b, curveId } of sides) {
    if (sliding.has(a) && sliding.has(b)) continue;
    const capEdges = addEdge(entities, at(a).position, at(b).position).edges;
    const source = curveId ? entities.curves.get(curveId) : undefined;
    if (source && curveId) {
      let copy = curveCopies.get(curveId);
      if (!copy) {
        copy = entities.addCurve(
          source.kind,
          source.center.clone().add(offset),
          source.normal.clone(),
          source.radius,
        ).id;
        curveCopies.set(curveId, copy);
      }
      for (const e of capEdges) if (!e.curveId) entities.setEdgeCurveId(e, copy);
    }
  }

  const created: Face[] = [];

  // Side faces for the edges that do not slide, facing out of the solid.
  const sideSign = sheet ? 1 : sign;
  for (const { a, b, slides } of sides) {
    if (slides) continue;
    const normal = b.position.clone().sub(a.position).cross(n).multiplyScalar(sideSign);
    if (normal.lengthSq() < 1e-12) continue;
    const side = placeFace(entities, [a, b, at(b), at(a)], [], normal.normalize());
    if (side) created.push(side);
  }

  // The cap: outward (along the normal for a moved face; away from the base for a sheet).
  const capNormal = sheet ? n.clone().multiplyScalar(sign) : n.clone();
  const capLoops = loops.map((loop) => loop.map(at));
  if (opposite) {
    // Cut through: the cap's outline is now a hole in the opposite face (or replaced it).
    const carved = findFace(entities, capLoops[0]!, capLoops.slice(1));
    if (carved) entities.removeFace(carved);
    // Walls that ran along the pushed face's boundary have collapsed strips left in their loops.
    trimSpurs(entities, facesAround(capLoops.flat()));
  } else {
    const cap = placeFace(entities, capLoops[0]!, capLoops.slice(1), capNormal);
    // The cap's outer loop closed before its holes were drawn, so the edges filled the holes
    // with faces of their own: the holes stay open.
    for (const hole of cap?.inner ?? []) {
      const filler = findFace(entities, hole, []);
      if (filler && !facesBefore.has(filler.id)) entities.removeFace(filler);
    }
    if (cap) {
      entities.setFaceMaterials(cap, front, back);
      created.push(cap);
    }
  }
  return created;
}

/**
 * How far `face` can be pushed in `direction` (1 along its normal, -1 against it) before it
 * reaches a parallel face of the same solid that faces the other way: the limit where a push
 * cuts through. Infinity when nothing is in the way.
 */
export function maxPushDistance(face: Face, direction: 1 | -1): number {
  if (direction > 0) return Infinity;
  const n = face.normal.clone().normalize();
  const probe = interiorPointOf(face);
  if (!probe) return Infinity;
  let best = Infinity;
  for (const other of solidOf(face)) {
    if (other === face || other.normal.dot(n) > -OPPOSITE) continue;
    const t = face.d + other.d; // other's plane is n·x = -other.d
    if (t <= POINT_EPS || t >= best) continue;
    if (containsPoint(other, probe.clone().addScaledVector(n, -t))) best = t;
  }
  return best;
}

// ---------------------------------------------------------------------------------------------

/** No boundary edge of the face has another face. */
function isSheet(entities: Entities, face: Face): boolean {
  return face
    .loops()
    .flatMap(loopPairs)
    .every(([a, b]) => [...(entities.edgeBetween(a, b)?.faces ?? [])].every((f) => f === face));
}

/** Where a block past the far face starts: the face's loops moved onto the far face, facing on along the push. */
interface BlockBase {
  loops: Vector3[][];
  /** The curve of each loop's edge `i` (from vertex `i` to `i + 1`), moved with the loops. */
  curves: (Curve | undefined)[][];
  normal: Vector3;
  front: string | undefined;
  back: string | undefined;
}

/** Read before the push changes the face: its outline, holes, curves and materials, `depth` into the solid. */
function blockBase(entities: Entities, face: Face, depth: number): BlockBase {
  const n = face.normal.clone().normalize();
  const shift = n.clone().multiplyScalar(-depth);
  const loops = face.loops();
  return {
    loops: loops.map((loop) => loop.map((v) => v.position.clone().add(shift))),
    curves: loops.map((loop) =>
      loopPairs(loop).map(([a, b]) => {
        const id = entities.edgeBetween(a, b)?.curveId;
        const curve = id ? entities.curves.get(id) : undefined;
        return curve && { ...curve, center: curve.center.clone().add(shift), normal: curve.normal.clone() };
      }),
    ),
    normal: n.negate(),
    front: face.frontMaterial,
    back: face.backMaterial,
  };
}

/**
 * The block past the far face: a new group holding the base, extruded `height` along its normal. The
 * group is empty to start with, so the base is added as it is, holes and all, without the sticky
 * kernel; curves are copied so circle sides come out soft.
 */
function buildBlock(entities: Entities, base: BlockBase, height: number): void {
  const group = entities.addGroup(new Matrix4(), 'Group');
  const inside = group.entities;
  const copies = new Map<string, string>();
  const loops = base.loops.map((positions, i) => {
    const vertices = positions.map((p) => inside.addVertex(p));
    loopPairs(vertices).forEach(([a, b], j) => {
      const edge = inside.addEdge(a, b);
      const curve = base.curves[i]![j];
      if (!curve) return;
      let copy = copies.get(curve.id);
      if (!copy) {
        copy = inside.addCurve(curve.kind, curve.center, curve.normal, curve.radius).id;
        copies.set(curve.id, copy);
      }
      inside.setEdgeCurveId(edge, copy);
    });
    return vertices;
  });
  const face = inside.addFace(
    orient(loops[0]!, base.normal, true),
    loops.slice(1).map((loop) => orient(loop, base.normal, false)),
    base.normal,
  );
  inside.setFaceMaterials(face, base.front, base.back);
  pushPull(inside, face, height);
}

/**
 * Every vertex of the face slides: the face moves, and lands flush where it meets coplanar faces.
 * Landing on `opposite` (the floor of a pocket pushed on to the bottom of the solid) cuts through.
 */
function moveFace(entities: Entities, face: Face, offset: Vector3, opposite: Face | null): Face[] {
  const id = face.id;
  transformVertices(entities, face.vertexSet(), new Matrix4().makeTranslation(offset.x, offset.y, offset.z));
  const moved = entities.faces.get(id);
  if (!moved) return [];

  // Rule 4c: a face pushed onto a face with the same outline (a box pushed flat onto its base)
  // replaces it.
  for (const twin of facesOnEdgesOf(moved)) {
    if (twin !== moved && twin.inner.length === 0 && moved.inner.length === 0 && sameFaceLoops(twin, moved.outer, []))
      entities.removeFace(twin);
  }
  if (opposite && entities.faces.get(opposite.id) === opposite) {
    cutOutline(entities, moved);
    return [];
  }
  // Rule 4c: a face pushed flush into a coplanar face with the same orientation merges with it.
  const flush: Edge[] = [];
  for (const pair of moved.loops().flatMap(loopPairs)) {
    const edge = entities.edgeBetween(pair[0], pair[1]);
    const others = edge ? [...edge.faces].filter((f) => f !== moved) : [];
    const other = others[0];
    if (
      edge &&
      others.length === 1 &&
      other &&
      other.normal.dot(moved.normal) > OPPOSITE &&
      samePlane({ n: other.normal, d: other.d }, { n: moved.normal, d: moved.d })
    ) {
      flush.push(edge);
    }
  }
  if (flush.length) {
    eraseEdges(entities, flush);
    return [];
  }
  return [moved];
}

/**
 * Cut through with a face that slid onto an opposite face: the face goes, and its outline is cut out
 * of the face it landed on. The outline is drawn again with the sticky kernel first, so edges it
 * lands on are split, then that face's region is rebuilt around it and the piece inside removed.
 */
function cutOutline(entities: Entities, moved: Face): void {
  const loops = moved.loops().map((loop) => loop.map((v) => v.position.clone()));
  entities.removeFace(moved);
  for (const loop of loops) for (const [a, b] of loopPairs(loop)) addEdge(entities, a, b);
  const vertices = loops.map((loop) => loop.map((p) => findVertexAt(entities, p)!));
  const outer = expand(entities, vertices[0]!);
  const edge = entities.edgeBetween(outer[0]!, outer[1]!);
  if (edge) findFaces(entities, edge);
  const carved = findFace(entities, vertices[0]!, vertices.slice(1));
  if (carved) entities.removeFace(carved);
  // Where the walls met the faces that slid, they are left with spurs: strips that collapsed.
  trimSpurs(entities, facesAround(vertices.flat()));
}

function facesAround(vertices: Vertex[]): Set<Face> {
  const result = new Set<Face>();
  for (const v of vertices) for (const e of v.edges) for (const f of e.faces) result.add(f);
  return result;
}

/** Finds the face with these loops (made by the sticky edges), turns it to `normal`, or adds it. */
function placeFace(entities: Entities, outer: Vertex[], inner: Vertex[][], normal: Vector3): Face | null {
  const o = expand(entities, outer);
  const i = inner.map((loop) => expand(entities, loop));
  if (o.length < 3) return null;
  let face = findFace(entities, o, i);
  if (!face) {
    ensureLoopEdges(entities, o);
    for (const loop of i) ensureLoopEdges(entities, loop);
    if (isSubdivided(entities, o, i, normal)) return null; // existing edges already cut it into faces
    face = entities.addFace(
      orient(o, normal, true),
      i.map((loop) => orient(loop, normal, false)),
      normal.clone(),
    );
    refitPlane(entities, face);
  } else if (face.normal.dot(normal) < 0) {
    reverseFace(entities, face);
  }
  return face;
}

function expand(entities: Entities, loop: Vertex[]): Vertex[] {
  return expandLoop(entities, loop, new Map(loop.map((v) => [v, v])));
}

/** The face whose loops are exactly these, looked up through the faces on the first vertex's edges. */
function findFace(entities: Entities, outer: Vertex[], inner: Vertex[][]): Face | undefined {
  const o = expand(entities, outer);
  const i = inner.map((loop) => expand(entities, loop));
  const first = o[0];
  if (!first) return undefined;
  for (const edge of first.edges) for (const f of edge.faces) if (sameFaceLoops(f, o, i)) return f;
  return undefined;
}

/** A loop turned counter-clockwise (outer) or clockwise (hole) about `normal`. */
function orient(loop: Vertex[], normal: Vector3, outer: boolean): Vertex[] {
  const area = newell(loop).dot(normal);
  return area >= 0 === outer ? loop : [...loop].reverse();
}

function newell(loop: Vertex[]): Vector3 {
  const sum = new Vector3();
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i]!.position;
    const b = loop[(i + 1) % loop.length]!.position;
    sum.x += (a.y - b.y) * (a.z + b.z);
    sum.y += (a.z - b.z) * (a.x + b.x);
    sum.z += (a.x - b.x) * (a.y + b.y);
  }
  return sum;
}

/**
 * The parallel face of the same solid, facing the other way, that lies in the plane `n·x = d`
 * under the pushed face: the face a push cuts through.
 */
function oppositeFaceAt(face: Face, n: Vector3, d: number): Face | null {
  const probe = interiorPointOf(face);
  if (!probe) return null;
  const onPlane = probe.clone().addScaledVector(n, d - face.d);
  for (const other of solidOf(face)) {
    if (other === face || other.normal.dot(n) > -OPPOSITE) continue;
    if (Math.abs(-other.d - d) > POINT_EPS) continue;
    if (containsPoint(other, onPlane)) return other;
  }
  return null;
}

/** A point strictly inside the face and outside its holes. */
function interiorPointOf(face: Face): Vector3 | null {
  const positions: number[] = [];
  triangulate(face, positions, []);
  if (positions.length < 9) return null;
  let best: Vector3 | null = null;
  let bestArea = 0;
  for (let i = 0; i + 8 < positions.length; i += 9) {
    const a = new Vector3(positions[i], positions[i + 1], positions[i + 2]);
    const b = new Vector3(positions[i + 3], positions[i + 4], positions[i + 5]);
    const c = new Vector3(positions[i + 6], positions[i + 7], positions[i + 8]);
    const area = b.clone().sub(a).cross(c.clone().sub(a)).length();
    if (area > bestArea) {
      bestArea = area;
      best = a.add(b).add(c).divideScalar(3);
    }
  }
  return best;
}

function containsPoint(face: Face, p: Vector3): boolean {
  const basis = makeBasis(face.normal, face.outer[0]!.position);
  const q = to2D(basis, p);
  if (!pointInPolygon(q, loopTo2D(basis, face.outer))) return false;
  return !face.inner.some((hole) => pointInPolygon(q, loopTo2D(basis, hole)));
}

/** Every face reachable from `face` through shared vertices, including the loops of holes and islands. */
function solidOf(face: Face): Set<Face> {
  const faces = new Set<Face>([face]);
  const stack = [face];
  const seen = new Set<Vertex>();
  while (stack.length) {
    for (const v of stack.pop()!.vertexSet()) {
      if (seen.has(v)) continue;
      seen.add(v);
      for (const e of v.edges) {
        for (const f of e.faces) {
          if (!faces.has(f)) {
            faces.add(f);
            stack.push(f);
          }
        }
      }
    }
  }
  return faces;
}

function facesOnEdgesOf(face: Face): Set<Face> {
  const result = new Set<Face>();
  for (const v of face.outer) for (const e of v.edges) for (const f of e.faces) result.add(f);
  return result;
}

function loopPairs<T>(loop: T[]): [T, T][] {
  return loop.map((v, i) => [v, loop[(i + 1) % loop.length]!] as [T, T]);
}

/** The vertex now standing for `v`: itself, or the one it was merged into. */
function current(entities: Entities, v: Vertex): Vertex {
  return entities.vertices.get(v.id) === v ? v : (findVertexAt(entities, v.position) ?? v);
}

/** The new piece of a split edge that runs along the push: no curve, no flags. */
function plainEdge(entities: Entities, edge: Edge | undefined): void {
  if (!edge) return;
  entities.setEdgeCurveId(edge, undefined);
  entities.setEdgeFlags(edge, false, false);
}
