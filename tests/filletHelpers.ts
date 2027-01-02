import { Vector3 } from 'three';
import { expect } from 'vitest';
import type { Edge } from '../src/core/Edge';
import type { Entities } from '../src/core/Entities';
import type { Face } from '../src/core/Face';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { applyFillet, planFillet, type FilletPlan } from '../src/core/ops/fillet';
import { applyCorner, planCorner } from '../src/core/ops/filletCorner';
import { pushPull } from '../src/core/ops/pushPull';
import { analyzeMesh, buildMesh, visitsForModel } from '../src/io/meshExport';

export const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);

/** A small seeded generator, so a failing case can be rerun. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function draw(e: Entities, ...pts: Vector3[]): void {
  for (let i = 0; i + 1 < pts.length; i++) addEdge(e, pts[i]!, pts[i + 1]!);
}

export function polygon(e: Entities, pts: Vector3[]): void {
  draw(e, ...pts, pts[0]!);
}

export function report(model: Model) {
  return analyzeMesh(buildMesh(visitsForModel(model), model.registry.materials));
}

/** The surface is closed, turned outwards, and has volume `volume` (mm³) when given. */
export function expectSolid(model: Model, volume?: number, tolerance = 1e-3): void {
  const r = report(model);
  expect(r).toMatchObject({ closed: true, inverted: false, openEdges: 0, inconsistentEdges: 0 });
  if (volume !== undefined) expect(Math.abs(r.volume - volume) / volume).toBeLessThan(tolerance);
}

/** A w × d × h box with its corner on the origin. */
export function box(model: Model, w = 1000, d = 1000, h = 1000): Entities {
  const e = model.root;
  polygon(e, [P(0, 0), P(w, 0), P(w, d), P(0, d)]);
  pushPull(e, [...e.faces.values()][0]!, h);
  return e;
}

/** The edge of `e` that joins the two given points (either way round). */
export function edgeAt(e: Entities, a: Vector3, b: Vector3): Edge {
  for (const edge of e.edges.values()) {
    const s = edge.start.position;
    const t = edge.end.position;
    if ((s.distanceTo(a) < 1e-6 && t.distanceTo(b) < 1e-6) || (s.distanceTo(b) < 1e-6 && t.distanceTo(a) < 1e-6)) {
      return edge;
    }
  }
  throw new Error(`no edge from ${a.toArray()} to ${b.toArray()}`);
}

export function plan(e: Entities, edges: Edge[], radius: number, segments = 8): FilletPlan {
  const out = planFillet(e, edges, radius, segments);
  if (!out.ok) throw new Error(out.reason);
  return out.plan;
}

export function fillet(e: Entities, edges: Edge[], radius: number, segments = 8) {
  return applyFillet(e, plan(e, edges, radius, segments));
}

/** A 1 m × 0.6 m rectangle with its four corners rounded. */
export function roundedRectangle(e: Entities, radius: number, segments: number): Face {
  polygon(e, [P(0, 0), P(1000, 0), P(1000, 600), P(0, 600)]);
  for (const p of [P(0, 0), P(1000, 0), P(1000, 600), P(0, 600)]) {
    const vertex = [...e.vertices.values()].find((v) => v.position.distanceTo(p) < 1e-6)!;
    const face = [...e.faces.values()][0]!;
    const out = planCorner(e, face, vertex, radius, segments);
    if (!out.ok) throw new Error(out.reason);
    applyCorner(e, out.plan);
  }
  return [...e.faces.values()][0]!;
}

export function facesWhere(e: Entities, test: (f: Face) => boolean): Face[] {
  return [...e.faces.values()].filter(test);
}

/** Every edge has two faces (a closed solid), by the entities' own links. */
export function expectTwoFaces(e: Entities): void {
  for (const edge of e.edges.values()) expect(edge.faces.size, `edge ${edge.id}`).toBe(2);
}

/** Positions of all vertices, in id order, for comparing before and after a refusal. */
export function snapshotOf(e: Entities): string {
  const v = [...e.vertices.values()].map((x) => `${x.id}:${x.position.toArray().join(',')}`).sort();
  const ed = [...e.edges.values()].map((x) => `${x.id}:${x.start.id}-${x.end.id}:${x.soft}${x.hidden}`).sort();
  const f = [...e.faces.values()].map((x) => `${x.id}:${x.outer.map((y) => y.id).join(',')}`).sort();
  return JSON.stringify([v, ed, f]);
}
