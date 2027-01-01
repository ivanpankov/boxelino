import { Vector3 } from 'three';
import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import { makeBasis, signedArea, to2D, type Vec2 } from '../geometry';
import { IN_PLANE_EPS, PLANE_EPS, POINT_EPS } from '../tolerance';
import type { Vertex } from '../Vertex';
import {
  arcOffsets,
  distanceToLine,
  lineMeetsLine,
  lineMeetsPlane,
  mitrePlane,
  rail,
  wedgeAngle,
  wedgeKind,
  wedgeOf,
  type Line,
} from './filletMath';

/**
 * Fillet and chamfer of edges between planar faces.
 *
 * `planFillet` works out the whole result without touching the model (or says why it cannot), and
 * `applyFillet` makes it. The plan is also what the tool previews, and the radius is clamped by trying
 * plans, so a refusal never leaves a half-made fillet. See `docs/architecture.md` for the geometry.
 */

export const DEFAULT_SEGMENTS = 8;
export const MAX_SEGMENTS = 99;
/** A cut edge is never shorter than this (mm). */
export const MIN_EDGE = 1;
/** Unit vectors whose cross product is shorter than this are parallel. */
const COLLINEAR = 1e-6;
/** The most edges a single fillet takes. */
const MAX_EDGES = 5000;
/** How many radii the clamp tries. */
const CLAMP_TRIES = 24;

// ---------------------------------------------------------------------------
// Messages

export const MESSAGES = {
  radius: 'The radius must be above zero.',
  none: 'Select or click an edge to round.',
  tooMany: 'Too many edges to round at once. Select fewer.',
  faces: 'An edge must join exactly two faces to be rounded.',
  sameFace: 'Both sides of this edge are the same face, so it cannot be rounded.',
  soft: 'Soft and hidden edges cannot be rounded.',
  curve: 'Edges of circles and arcs cannot be rounded.',
  flat: 'The two faces are in one plane, so there is nothing to round.',
  sharp: 'The two faces fold back onto each other too tightly to round.',
  notFlat: 'A face next to this edge is not flat, so the edge cannot be rounded.',
  openEnd: 'The edge ends where no other face meets it, so it cannot be rounded.',
  moreFaces: 'More than three faces meet at the end of this edge, so it cannot be rounded.',
  threeEdges: 'Three rounded edges meet at one corner. Round fewer of that corner’s edges at a time.',
  angles:
    'Two edges meet at a corner where they meet their common face at different angles, so they cannot be rounded together.',
  along: 'The edge runs along the face it ends on, so it cannot be rounded.',
  noRoom: 'There is no room to round here: the faces next to the edge are too narrow.',
  structure: 'The edges around this one are arranged in a way the Fillet tool cannot round.',
  cornerSolid: 'This corner has other edges or faces attached to it. Round an edge instead.',
  cornerStraight: 'This corner is nearly straight, so there is nothing to round.',
  cornerSharp: 'This corner is too sharp to round.',
  cornerNone: 'Click a corner of a flat face to round it.',
} as const;

// ---------------------------------------------------------------------------
// Topology (independent of the radius)

interface Side {
  face: Face;
  /** Unit direction from the edge into the face, perpendicular to the edge. */
  u: Vector3;
}

/** A straight run of rounded edges between the same two planes: it is rounded as one strip. */
interface Run {
  index: number;
  edges: Edge[];
  /** `edges.length + 1` vertices from one end to the other. */
  verts: Vertex[];
  /** Unit direction along the run. */
  d: Vector3;
  uA: Vector3;
  uB: Vector3;
  nA: Vector3;
  /** The face with direction `uA` / `uB` at each segment. */
  aFaces: Face[];
  bFaces: Face[];
  /** True when the faces' wedge is on the solid side of A, so the strip bulges outwards. */
  convex: boolean;
}

type Role =
  | { kind: 'end1'; run: Run; e: Edge; fA: Edge; fB: Edge }
  | { kind: 'end2'; run1: Run; run2: Run; e1: Edge; e2: Edge; f: Edge; f12: Face }
  | { kind: 'through'; run: Run; at: number; gA?: Edge; gB?: Edge };

interface Topology {
  runs: Run[];
  roles: Map<Vertex, Role>;
  rounded: Set<Edge>;
  /** The faces whose loops change. */
  faces: Set<Face>;
}

export type Refused = { ok: false; reason: string };
export const refuse = (reason: string): Refused => ({ ok: false, reason });

function edgeFaces(e: Edge): Face[] {
  return [...e.faces];
}

/** The unit direction from `e` into `face`, perpendicular to `e`, or null when `face` has no such edge. */
function faceSide(face: Face, e: Edge): Vector3 | null {
  for (const loop of face.loops()) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i]!;
      const b = loop[(i + 1) % loop.length]!;
      if ((a === e.start && b === e.end) || (a === e.end && b === e.start)) {
        // The face is on the left of every loop, so the inside is the normal crossed with the direction.
        return new Vector3().crossVectors(face.normal, b.position.clone().sub(a.position)).normalize();
      }
    }
  }
  return null;
}

function sidesOf(e: Edge): [Side, Side] | null {
  const [f1, f2] = edgeFaces(e);
  if (!f1 || !f2) return null;
  const u1 = faceSide(f1, e);
  const u2 = faceSide(f2, e);
  return u1 && u2
    ? [
        { face: f1, u: u1 },
        { face: f2, u: u2 },
      ]
    : null;
}

function isFlat(face: Face): boolean {
  for (const loop of face.loops()) {
    for (const v of loop) if (Math.abs(face.normal.dot(v.position) - face.d) > PLANE_EPS * 10) return false;
  }
  return true;
}

/** Why an edge cannot be rounded by itself, or null. */
function checkEdge(entities: Entities, e: Edge): string | null {
  if (e.faces.size !== 2) return MESSAGES.faces;
  if (e.soft || e.hidden) return MESSAGES.soft;
  const curve = e.curveId ? entities.curves.get(e.curveId) : undefined;
  if (curve && curve.kind !== 'polygon') return MESSAGES.curve;
  const [f1, f2] = edgeFaces(e);
  if (f1 === f2) return MESSAGES.sameFace;
  if (!isFlat(f1!) || !isFlat(f2!)) return MESSAGES.notFlat;
  const sides = sidesOf(e);
  if (!sides) return MESSAGES.structure;
  const kind = wedgeKind(wedgeAngle(sides[0].u, sides[1].u));
  if (kind === 'flat') return MESSAGES.flat;
  if (kind === 'sharp') return MESSAGES.sharp;
  return null;
}

const same = (a: Vector3, b: Vector3) => a.dot(b) > 1 - COLLINEAR;

/** Orders `uA`/`uB` the way the run does, or null when the edge's faces do not match. */
function matchSides(run: { uA: Vector3; uB: Vector3 }, sides: [Side, Side]): { a: Side; b: Side } | null {
  const [s1, s2] = sides;
  if (same(s1.u, run.uA) && same(s2.u, run.uB)) return { a: s1, b: s2 };
  if (same(s2.u, run.uA) && same(s1.u, run.uB)) return { a: s2, b: s1 };
  return null;
}

/** Grows an edge into its run: collinear edges that join the same two planes, through vertices where they continue. */
function growRun(entities: Entities, start: Edge, index: number): Run | Refused {
  const sides = sidesOf(start)!;
  const [sa, sb] = sides;
  const edges = [start];
  const aFaces = [sa.face];
  const bFaces = [sb.face];
  const verts = [start.start, start.end];
  const dir = (from: Vertex, e: Edge) => e.directionFrom(from);

  const extend = (atEnd: boolean): void => {
    for (;;) {
      const v = atEnd ? verts[verts.length - 1]! : verts[0]!;
      const last = atEnd ? edges[edges.length - 1]! : edges[0]!;
      const away = dir(v, last);
      let next: Edge | undefined;
      let match: { a: Side; b: Side } | null = null;
      for (const g of v.edges) {
        if (g === last || checkEdge(entities, g)) continue;
        const gd = dir(v, g);
        if (new Vector3().crossVectors(away, gd).length() > COLLINEAR || away.dot(gd) > 0) continue;
        const m = matchSides({ uA: sa.u, uB: sb.u }, sidesOf(g)!);
        if (m && same(m.a.face.normal, sa.face.normal)) {
          next = g;
          match = m;
          break;
        }
      }
      if (!next || !match) return;
      const other = next.other(v);
      if (verts.includes(other)) return;
      if (atEnd) {
        edges.push(next);
        aFaces.push(match.a.face);
        bFaces.push(match.b.face);
        verts.push(other);
      } else {
        edges.unshift(next);
        aFaces.unshift(match.a.face);
        bFaces.unshift(match.b.face);
        verts.unshift(other);
      }
    }
  };
  extend(true);
  extend(false);

  const d = verts[verts.length - 1]!.position.clone().sub(verts[0]!.position).normalize();
  // Convex when B's side lies behind A.
  const convex = sa.face.normal.dot(sb.u) < 0;
  return { index, edges, verts, d, uA: sa.u, uB: sb.u, nA: sa.face.normal.clone(), aFaces, bFaces, convex };
}

/** Analyses which edges are rounded, how they join, and what every vertex needs. */
function analyse(entities: Entities, selected: readonly Edge[]): ({ ok: true } & Topology) | Refused {
  if (!selected.length) return refuse(MESSAGES.none);
  if (selected.length > MAX_EDGES) return refuse(MESSAGES.tooMany);
  for (const e of selected) {
    if (entities.edges.get(e.id) !== e) return refuse(MESSAGES.structure);
    const why = checkEdge(entities, e);
    if (why) return refuse(why);
  }

  const runs: Run[] = [];
  const runOf = new Map<Edge, Run>();
  for (const e of selected) {
    if (runOf.has(e)) continue;
    const run = growRun(entities, e, runs.length);
    if ('ok' in run) return run;
    runs.push(run);
    for (const g of run.edges) runOf.set(g, run);
  }
  const rounded = new Set(runOf.keys());

  const roles = new Map<Vertex, Role>();
  const faces = new Set<Face>();
  for (const run of runs) {
    for (let i = 0; i < run.verts.length; i++) {
      const v = run.verts[i]!;
      if (roles.has(v)) continue;
      const here = [...v.edges].filter((e) => rounded.has(e));
      if (here.length >= 3) return refuse(MESSAGES.threeEdges);
      const role = here.length === 1 ? endRole(run, v, here[0]!) : here.length === 2 ? pairRole(runOf, v, here) : null;
      if (!role) return refuse(MESSAGES.structure);
      if ('ok' in role) return role;
      roles.set(v, role);
      for (const e of v.edges) for (const f of e.faces) faces.add(f);
    }
  }
  return { ok: true, runs, roles, rounded, faces };
}

/** The end of a run: three edges and three faces meet at the vertex, the third face closing it. */
function endRole(run: Run, v: Vertex, e: Edge): Role | Refused {
  if (v.edges.size !== 3) return refuse(v.edges.size < 3 ? MESSAGES.openEnd : MESSAGES.moreFaces);
  const at = run.edges.indexOf(e);
  const a = run.aFaces[at]!;
  const b = run.bFaces[at]!;
  const others = [...v.edges].filter((x) => x !== e);
  const fA = others.find((x) => x.faces.has(a));
  const fB = others.find((x) => x.faces.has(b));
  if (!fA || !fB || fA === fB) return refuse(MESSAGES.openEnd);
  const common = [...fA.faces].filter((f) => f !== a && fB.faces.has(f) && f !== b);
  if (fA.faces.size !== 2 || fB.faces.size !== 2)
    return refuse(fA.faces.size < 2 || fB.faces.size < 2 ? MESSAGES.openEnd : MESSAGES.moreFaces);
  if (common.length !== 1) return refuse(MESSAGES.openEnd);
  return { kind: 'end1', run, e, fA, fB };
}

/** A vertex with two rounded edges: a corner of two runs (a mitre) or a vertex inside a run. */
function pairRole(runOf: Map<Edge, Run>, v: Vertex, here: Edge[]): Role | Refused {
  const [e1, e2] = here as [Edge, Edge];
  const run1 = runOf.get(e1)!;
  const run2 = runOf.get(e2)!;
  if (run1 === run2) {
    const at = run1.verts.indexOf(v);
    if (at <= 0 || at >= run1.verts.length - 1) return refuse(MESSAGES.structure);
    const extras = [...v.edges].filter((e) => e !== e1 && e !== e2);
    let gA: Edge | undefined;
    let gB: Edge | undefined;
    for (const g of extras) {
      if (g.faces.size !== 2) return refuse(MESSAGES.moreFaces);
      const gd = g.directionFrom(v);
      const inA = Math.abs(gd.dot(run1.nA)) < IN_PLANE_EPS && gd.dot(run1.uA) > 0.05;
      // The plane of B is the one with normal perpendicular to d and uB.
      const nB = new Vector3().crossVectors(run1.d, run1.uB).normalize();
      const inB = Math.abs(gd.dot(nB)) < IN_PLANE_EPS && gd.dot(run1.uB) > 0.05;
      if (inA && !gA) gA = g;
      else if (inB && !gB) gB = g;
      else return refuse(MESSAGES.moreFaces);
    }
    return { kind: 'through', run: run1, at, ...(gA && { gA }), ...(gB && { gB }) };
  }
  if (v.edges.size !== 3) return refuse(v.edges.size < 3 ? MESSAGES.openEnd : MESSAGES.moreFaces);
  const f = [...v.edges].find((e) => e !== e1 && e !== e2)!;
  const common = edgeFaces(e1).filter((x) => e2.faces.has(x));
  if (common.length !== 1) return refuse(MESSAGES.structure);
  const f12 = common[0]!;
  const f1f = edgeFaces(e1).find((x) => x !== f12)!;
  const f2f = edgeFaces(e2).find((x) => x !== f12)!;
  if (f.faces.size !== 2 || !f.faces.has(f1f) || !f.faces.has(f2f) || f1f === f2f) return refuse(MESSAGES.openEnd);
  return { kind: 'end2', run1, run2, e1, e2, f, f12 };
}

// ---------------------------------------------------------------------------
// The plan

export interface PlanNode {
  pos: Vector3;
  /** An existing vertex that stays as it is. */
  vertex?: Vertex;
}

export interface PlanFace {
  outer: number[];
  inner: number[][];
  normal: Vector3;
  front: string | undefined;
  back: string | undefined;
  /** A strip face is new; a cut face replaces one that exists. */
  strip: boolean;
}

export interface EdgeSpec {
  soft: boolean;
  hidden: boolean;
  curveId?: string;
}

export interface FilletPlan {
  /** The radius asked for and the one used (smaller when the faces could not take it). */
  requested: number;
  radius: number;
  segments: number;
  nodes: PlanNode[];
  faces: PlanFace[];
  removeFaces: Face[];
  removeEdges: Edge[];
  removeVertices: Vertex[];
  /** Flags of the edges the plan creates, by `a,b` node ids (smaller first). */
  specs: Map<string, EdgeSpec>;
  /** Curves that no longer describe their edges and are dissolved. */
  dissolve: Set<string>;
  /** Every rounded edge, for reporting. */
  rounded: Edge[];
}

export type FilletOutcome = { ok: true; plan: FilletPlan } | Refused;

const pairKey = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);

type Built = { ok: true; plan: FilletPlan } | Refused | { ok: false; invalid: true; reason: string };

class Builder {
  readonly nodes: PlanNode[] = [];
  private readonly ofVertex = new Map<Vertex, number>();
  /** Stations of each run at each of its vertices: `segments + 1` node ids from rail 0 to rail n. */
  private readonly stations = new Map<string, number[]>();
  private readonly offsets = new Map<Run, Vector3[]>();
  private readonly specs = new Map<string, EdgeSpec>();
  private readonly faces: PlanFace[] = [];
  /** Positions of loops of the faces that were cut, for validity. */
  private readonly cuts: { face: Face; loops: number[][] }[] = [];
  /** Edges that are pieces of an arc, not cut-back copies of old edges. */
  private readonly arcs = new Set<string>();

  constructor(
    private readonly entities: Entities,
    private readonly topo: Topology,
    private readonly radius: number,
    private readonly n: number,
  ) {}

  private add(pos: Vector3): number {
    this.nodes.push({ pos });
    return this.nodes.length - 1;
  }

  private nodeOf(v: Vertex): number {
    let id = this.ofVertex.get(v);
    if (id === undefined) {
      this.nodes.push({ pos: v.position.clone(), vertex: v });
      id = this.nodes.length - 1;
      this.ofVertex.set(v, id);
    }
    return id;
  }

  private key(run: Run, v: Vertex): string {
    return `${run.index}|${v.id}`;
  }

  private setSpec(a: number, b: number, spec: EdgeSpec): void {
    const key = pairKey(a, b);
    if (!this.specs.has(key)) this.specs.set(key, spec);
  }

  build(): Built {
    const { runs, roles } = this.topo;
    for (const run of runs) {
      const offs = arcOffsets(run.uA, run.uB, this.radius, this.n);
      if (!offs.length) return refuse(MESSAGES.structure);
      this.offsets.set(run, offs);
    }
    // Mitres first: they decide the stations of both runs at a corner.
    for (const [v, role] of roles) {
      if (role.kind !== 'end2') continue;
      const failed = this.mitre(v, role);
      if (failed) return failed;
    }
    for (const [v, role] of roles) {
      const failed =
        role.kind === 'end1'
          ? this.endStations(v, role)
          : role.kind === 'through'
            ? this.throughStations(v, role)
            : null;
      if (failed) return failed;
    }
    for (const run of runs) {
      // Stations must follow each other along the run, or the strip folds over itself.
      for (let i = 0; i + 1 < run.verts.length; i++) {
        const a = this.stations.get(this.key(run, run.verts[i]!))!;
        const b = this.stations.get(this.key(run, run.verts[i + 1]!))!;
        for (let k = 0; k <= this.n; k++) {
          const along = this.nodes[b[k]!]!.pos.clone().sub(this.nodes[a[k]!]!.pos).dot(run.d);
          if (along < MIN_EDGE) return this.invalid();
        }
      }
    }
    const cutFailed = this.cutFaces();
    if (cutFailed) return cutFailed;
    for (const run of runs) this.strips(run);

    const plan = this.finish();
    return this.valid() ? { ok: true, plan } : this.invalid();
  }

  private invalid(): Built {
    return { ok: false, invalid: true, reason: MESSAGES.noRoom };
  }

  // ------------------------------------------------------------ stations

  private setStations(run: Run, v: Vertex, ids: number[]): void {
    this.stations.set(this.key(run, v), ids);
  }

  private rails(run: Run, at: Vector3): Line[] {
    return this.offsets.get(run)!.map((o) => rail(at, run.d, o));
  }

  /** A run's end at a vertex of three faces: its rails stop on the third face. */
  private endStations(v: Vertex, role: Extract<Role, { kind: 'end1' }>): Refused | null {
    const { run, fA, fB } = role;
    const c = [...fA.faces].find((f) => fB.faces.has(f))!;
    const ids: number[] = [];
    for (const line of this.rails(run, v.position)) {
      const p = lineMeetsPlane(line, c.normal, c.d);
      if (!p) return refuse(MESSAGES.along);
      ids.push(this.add(p));
    }
    this.setStations(run, v, ids);
    return null;
  }

  /** A vertex inside a run, with or without lines drawn across one of its faces. */
  private throughStations(v: Vertex, role: Extract<Role, { kind: 'through' }>): Refused | null {
    const { run, gA, gB } = role;
    const offs = this.offsets.get(run)!;
    const shift = (g: Edge | undefined, u: Vector3, off: Vector3): number => {
      if (!g) return 0;
      const gd = g.directionFrom(v);
      // The line meets the rail where its component along u reaches the offset's.
      return (off.dot(u) / gd.dot(u)) * gd.dot(run.d);
    };
    const s0 = shift(gA, run.uA, offs[0]!);
    const sn = shift(gB, run.uB, offs[this.n]!);
    const ids = offs.map((o, k) =>
      this.add(
        v.position
          .clone()
          .add(o)
          .addScaledVector(run.d, s0 + ((sn - s0) * k) / this.n),
      ),
    );
    this.setStations(run, v, ids);
    return null;
  }

  /** Two runs meeting at a vertex: their strips share the points of a planar mitre curve. */
  private mitre(v: Vertex, role: Extract<Role, { kind: 'end2' }>): Refused | null {
    const { run1, run2, e1, e2, f, f12 } = role;
    const d1 = e1.directionFrom(v);
    const d2 = e2.directionFrom(v);
    const o1 = this.offsets.get(run1)!;
    const o2 = this.offsets.get(run2)!;
    const w1 = wedgeOf(run1.uA, run1.uB, this.radius)!;
    const w2 = wedgeOf(run2.uA, run2.uB, this.radius)!;
    const axis1: Line = { point: v.position.clone().addScaledVector(w1.bisector, w1.centre), dir: d1 };
    const axis2: Line = { point: v.position.clone().addScaledVector(w2.bisector, w2.centre), dir: d2 };
    const x = lineMeetsLine(axis1, axis2, POINT_EPS);
    if (!x) return refuse(MESSAGES.angles);
    const plane = mitrePlane(x, d1, d2);
    if (!plane) return refuse(MESSAGES.angles);
    const rails2 = o2.map((o) => rail(v.position, d2, o));
    const ids1: number[] = [];
    const ids2: (number | undefined)[] = new Array<number | undefined>(this.n + 1).fill(undefined);
    for (let k = 0; k <= this.n; k++) {
      const p = lineMeetsPlane(rail(v.position, d1, o1[k]!), plane.n, plane.d);
      if (!p) return refuse(MESSAGES.angles);
      const id = this.add(p);
      ids1.push(id);
      const match = rails2.findIndex((line, j) => ids2[j] === undefined && distanceToLine(p, line) < POINT_EPS);
      if (match < 0) return refuse(MESSAGES.angles);
      ids2[match] = id;
    }
    // The shared face is on the same side of both strips, and the third edge runs through the far points.
    const side1 = run1.aFaces[run1.edges.indexOf(e1)] === f12 ? 0 : this.n;
    const side2 = run2.aFaces[run2.edges.indexOf(e2)] === f12 ? 0 : this.n;
    if (ids2[side2] !== ids1[side1] || ids2[this.n - side2] !== ids1[this.n - side1]) return refuse(MESSAGES.angles);
    const far = this.nodes[ids1[this.n - side1]!]!.pos;
    if (distanceToLine(far, { point: f.start.position, dir: f.directionFrom(f.start) }) > POINT_EPS)
      return refuse(MESSAGES.angles);
    this.setStations(run1, v, ids1);
    this.setStations(run2, v, ids2 as number[]);
    return null;
  }

  // ------------------------------------------------------------ faces

  /** The nodes that replace the corner of a loop at `v`, in the order the loop walks them. */
  private corner(face: Face, v: Vertex, ep: Edge, en: Edge): number[] | null {
    const role = this.topo.roles.get(v)!;
    if (role.kind === 'end1') {
      const st = this.stations.get(this.key(role.run, v))!;
      const { e, fA, fB } = role;
      if (ep === e || en === e) {
        const other = ep === e ? en : ep;
        return other === fA ? [st[0]!] : other === fB ? [st[this.n]!] : null;
      }
      if (ep === fA && en === fB) return [...st];
      if (ep === fB && en === fA) return [...st].reverse();
      return null;
    }
    if (role.kind === 'end2') {
      const { run1, e1, e2, f, f12 } = role;
      const st = this.stations.get(this.key(run1, v))!;
      const near = run1.aFaces[run1.edges.indexOf(e1)] === f12 ? 0 : this.n;
      const set = [ep, en];
      if (set.includes(e1) && set.includes(e2)) return [st[near]!];
      if (set.includes(f) && (set.includes(e1) || set.includes(e2))) return [st[this.n - near]!];
      return null;
    }
    const { run, at } = role;
    const st = this.stations.get(this.key(run, v))!;
    const e = [ep, en].find((x) => x === run.edges[at - 1] || x === run.edges[at]);
    if (!e) return null;
    const seg = run.edges.indexOf(e);
    if (run.aFaces[seg] === face) return [st[0]!];
    if (run.bFaces[seg] === face) return [st[this.n]!];
    return null;
  }

  private cutFaces(): Refused | null {
    const { roles, rounded } = this.topo;
    for (const face of this.topo.faces) {
      const loops: number[][] = [];
      for (const loop of face.loops()) {
        const m = loop.length;
        const lists: number[][] = [];
        for (let i = 0; i < m; i++) {
          const v = loop[i]!;
          if (!roles.has(v)) {
            lists.push([this.nodeOf(v)]);
            continue;
          }
          const ep = this.entities.edgeBetween(loop[(i + m - 1) % m]!, v)!;
          const en = this.entities.edgeBetween(v, loop[(i + 1) % m]!)!;
          const list = this.corner(face, v, ep, en);
          if (!list) return refuse(MESSAGES.structure);
          lists.push(list);
        }
        const out: number[] = [];
        for (let i = 0; i < m; i++) {
          const list = lists[i]!;
          for (let j = 0; j + 1 < list.length; j++) {
            this.setSpec(list[j]!, list[j + 1]!, { soft: false, hidden: false });
            this.arcs.add(pairKey(list[j]!, list[j + 1]!));
          }
          const from = loop[i]!;
          const to = loop[(i + 1) % m]!;
          const next = lists[(i + 1) % m]!;
          if (roles.has(from) || roles.has(to)) {
            const old = this.entities.edgeBetween(from, to)!;
            this.setSpec(list[list.length - 1]!, next[0]!, this.specOf(old, rounded.has(old)));
          }
          out.push(...list);
        }
        loops.push(out);
      }
      this.cuts.push({ face, loops });
      this.faces.push({
        outer: loops[0]!,
        inner: loops.slice(1),
        normal: face.normal.clone(),
        front: face.frontMaterial,
        back: face.backMaterial,
        strip: false,
      });
    }
    return null;
  }

  private specOf(old: Edge, seam: boolean): EdgeSpec {
    // A seam between a strip and the face it was cut from is hidden: no line, and no shading across it.
    if (seam) return { soft: false, hidden: true };
    return { soft: old.soft, hidden: old.hidden, ...(old.curveId && { curveId: old.curveId }) };
  }

  // ------------------------------------------------------------ strips

  private strips(run: Run): void {
    const offs = this.offsets.get(run)!;
    const w = wedgeOf(run.uA, run.uB, this.radius)!;
    const centre = w.bisector.clone().multiplyScalar(w.centre);
    const half = Math.ceil(this.n / 2);
    for (let i = 0; i < run.edges.length; i++) {
      const a = this.stations.get(this.key(run, run.verts[i]!))!;
      const b = this.stations.get(this.key(run, run.verts[i + 1]!))!;
      const first = i === 0;
      const last = i === run.edges.length - 1;
      for (let k = 0; k < this.n; k++) {
        const loop = [a[k]!, b[k]!, b[k + 1]!, a[k + 1]!];
        const pts = loop.map((id) => this.nodes[id]!.pos);
        const normal = newell(pts);
        const radial = offs[k]!.clone()
          .add(offs[k + 1]!)
          .multiplyScalar(0.5)
          .sub(centre);
        if (normal.dot(run.convex ? radial : radial.negate()) < 0) {
          loop.reverse();
          normal.negate();
        }
        const from = k < half ? run.aFaces[i]! : run.bFaces[i]!;
        this.faces.push({
          outer: loop,
          inner: [],
          normal,
          front: from.frontMaterial,
          back: from.backMaterial,
          strip: true,
        });
        // Along the rails: the first and last meet the cut faces, the rest are inside the strip.
        const seam = k === 0;
        this.setSpec(a[k]!, b[k]!, { soft: !seam, hidden: seam });
        if (k + 1 === this.n) this.setSpec(a[k + 1]!, b[k + 1]!, { soft: false, hidden: true });
      }
      // Across the strip: inside a run they are soft, unless they carry a line on over it; at a run's
      // end the arc is a visible corner of the face it ends on, and a mitre between two strips is soft
      // once there are several segments.
      for (const [v, edge] of [
        [run.verts[i]!, first],
        [run.verts[i + 1]!, last],
      ] as const) {
        const st = this.stations.get(this.key(run, v))!;
        const role = this.topo.roles.get(v)!;
        // A drawn line that reaches the edge from both faces goes on across the strip.
        const crossed = role.kind === 'through' && !!role.gA?.visible && !!role.gB?.visible;
        const soft = !crossed && (!edge || role.kind === 'through' || (role.kind === 'end2' && this.n > 1));
        for (let k = 0; k < this.n; k++) this.setSpec(st[k]!, st[k + 1]!, { soft, hidden: false });
      }
    }
  }

  // ------------------------------------------------------------ result

  private finish(): FilletPlan {
    const { roles, rounded } = this.topo;
    const removeEdges = new Set<Edge>();
    const dissolve = new Set<string>();
    for (const v of roles.keys()) for (const e of v.edges) removeEdges.add(e);
    for (const e of removeEdges) {
      if (!e.curveId) continue;
      dissolve.add(e.curveId);
    }
    return {
      requested: this.radius,
      radius: this.radius,
      segments: this.n,
      nodes: this.nodes,
      faces: this.faces,
      removeFaces: [...this.topo.faces],
      removeEdges: [...removeEdges],
      removeVertices: [...roles.keys()],
      specs: this.specs,
      dissolve,
      rounded: [...rounded],
    };
  }

  /** Every cut face keeps its orientation and stays a simple polygon, and no cut edge is shorter than a millimetre. */
  private valid(): boolean {
    for (const { face, loops } of this.cuts) {
      const basis = makeBasis(face.normal, face.outer[0]!.position);
      const original = face.loops();
      for (let li = 0; li < loops.length; li++) {
        const loop = loops[li]!;
        const pts: Vec2[] = loop.map((id) => to2D(basis, this.nodes[id]!.pos));
        const before = signedArea(original[li]!.map((v) => to2D(basis, v.position)));
        const after = signedArea(pts);
        if (after * before <= 0 || Math.abs(after) < 1e-6) return false;
        const m = loop.length;
        const isNew = loop.map((id) => !this.nodes[id]!.vertex);
        for (let i = 0; i < m; i++) {
          const a = loop[i]!;
          const b = loop[(i + 1) % m]!;
          if (!isNew[i] && !isNew[(i + 1) % m]) continue;
          const len = this.nodes[a]!.pos.distanceTo(this.nodes[b]!.pos);
          if (len < POINT_EPS) return false;
          if (len < MIN_EDGE && this.isCut(a, b)) return false;
          for (let j = 0; j < m; j++) {
            if (j === i || (j + 1) % m === i || (i + 1) % m === j) continue;
            if (crosses(pts[i]!, pts[(i + 1) % m]!, pts[j]!, pts[(j + 1) % m]!)) return false;
          }
        }
      }
    }
    return true;
  }

  /** An edge that comes from cutting an old one back, not a piece of an arc. */
  private isCut(a: number, b: number): boolean {
    return !this.arcs.has(pairKey(a, b));
  }
}

/** The unit normal of a polygon from its vertices. */
function newell(pts: readonly Vector3[]): Vector3 {
  const n = new Vector3();
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    n.x += (p.y - q.y) * (p.z + q.z);
    n.y += (p.z - q.z) * (p.x + q.x);
    n.z += (p.x - q.x) * (p.y + q.y);
  }
  return n.normalize();
}

/** Whether two segments cross each other properly (touching at an end does not count). */
export function crosses(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const eps = 1e-9;
  const d1 = o(a, b, c);
  const d2 = o(a, b, d);
  const d3 = o(c, d, a);
  const d4 = o(c, d, b);
  return ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps));
}

/**
 * Plans the rounding of `edges` (and the straight runs they belong to) with `radius` and `segments`
 * flat strips, or says why it cannot. A radius the faces cannot take is reduced to the largest that
 * they can; `plan.radius` is the one used.
 */
export function planFillet(
  entities: Entities,
  edges: readonly Edge[],
  radius: number,
  segments = DEFAULT_SEGMENTS,
): FilletOutcome {
  if (!(radius > POINT_EPS)) return refuse(MESSAGES.radius);
  const n = Math.max(1, Math.min(MAX_SEGMENTS, Math.round(segments)));
  const topo = analyse(entities, edges);
  if (!topo.ok) return topo;

  const attempt = (r: number): Built => new Builder(entities, topo, r, n).build();
  let built = attempt(radius);
  if (built.ok) return { ok: true, plan: { ...built.plan, requested: radius } };
  if (!('invalid' in built)) return built;

  // Too large: find the largest radius the faces can take.
  let lo = 0;
  let hi = radius;
  let best: Built | null = null;
  for (let i = 0; i < CLAMP_TRIES; i++) {
    const mid = (lo + hi) / 2;
    built = attempt(mid);
    if (built.ok) {
      best = built;
      lo = mid;
    } else if ('invalid' in built) hi = mid;
    else return built;
  }
  if (!best || !best.ok) return refuse(MESSAGES.noRoom);
  return { ok: true, plan: { ...best.plan, requested: radius } };
}

// ---------------------------------------------------------------------------
// Applying

export interface FilletResult {
  faces: Face[];
  edges: Edge[];
  removedFaces: number[];
  removedEdges: number[];
  removedVertices: number[];
}

/** Makes what `planFillet` worked out. The model must not have changed since. */
export function applyFillet(entities: Entities, plan: FilletPlan): FilletResult {
  const result: FilletResult = { faces: [], edges: [], removedFaces: [], removedEdges: [], removedVertices: [] };
  const vertices = plan.nodes.map((node) => node.vertex ?? entities.addVertex(node.pos));

  for (const f of plan.removeFaces) {
    result.removedFaces.push(f.id);
    entities.removeFace(f);
  }
  for (const e of plan.removeEdges) {
    result.removedEdges.push(e.id);
    entities.removeEdge(e);
  }
  for (const v of plan.removeVertices) {
    result.removedVertices.push(v.id);
    entities.removeVertex(v);
  }

  const ensure = (a: number, b: number): void => {
    const va = vertices[a]!;
    const vb = vertices[b]!;
    if (entities.edgeBetween(va, vb)) return;
    const edge = entities.addEdge(va, vb);
    const spec = plan.specs.get(pairKey(a, b));
    if (spec) {
      entities.setEdgeFlags(edge, spec.soft, spec.hidden);
      if (spec.curveId) entities.setEdgeCurveId(edge, spec.curveId);
    }
    result.edges.push(edge);
  };
  for (const pf of plan.faces) {
    for (const loop of [pf.outer, ...pf.inner]) {
      for (let i = 0; i < loop.length; i++) ensure(loop[i]!, loop[(i + 1) % loop.length]!);
    }
    const face = entities.addFace(
      pf.outer.map((id) => vertices[id]!),
      pf.inner.map((loop) => loop.map((id) => vertices[id]!)),
      pf.normal,
    );
    entities.setFaceMaterials(face, pf.front, pf.back);
    result.faces.push(face);
  }

  // A curve whose edges were cut no longer describes them: its pieces stay as plain edges.
  for (const id of plan.dissolve) {
    for (const e of entities.edges.values()) if (e.curveId === id) entities.setEdgeCurveId(e, undefined);
    if (entities.curves.has(id)) entities.removeCurve(id);
  }
  return result;
}

/** The new outline of a plan for a preview: the edges of every face it makes that are not there already. */
export function planOutline(plan: FilletPlan): [Vector3, Vector3][] {
  const seen = new Set<string>();
  const out: [Vector3, Vector3][] = [];
  for (const pf of plan.faces) {
    for (const loop of [pf.outer, ...pf.inner]) {
      for (let i = 0; i < loop.length; i++) {
        const a = loop[i]!;
        const b = loop[(i + 1) % loop.length]!;
        const key = pairKey(a, b);
        if (seen.has(key) || (plan.nodes[a]!.vertex && plan.nodes[b]!.vertex)) continue;
        seen.add(key);
        out.push([plan.nodes[a]!.pos, plan.nodes[b]!.pos]);
      }
    }
  }
  return out;
}
