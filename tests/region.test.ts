import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { History } from '../src/commands/History';
import type { Entities } from '../src/core/Entities';
import type { Face } from '../src/core/Face';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { addPolyline } from '../src/core/ops/addPolyline';
import { offset } from '../src/core/ops/offset';
import { pushPull } from '../src/core/ops/pushPull';
import { copyRegion, pushRegion } from '../src/core/ops/region';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);

function square(e: Entities, size = 1000): Face {
  addEdge(e, P(0, 0), P(size, 0));
  addEdge(e, P(size, 0), P(size, size));
  addEdge(e, P(size, size), P(0, size));
  addEdge(e, P(0, size), P(0, 0));
  return [...e.faces.values()][0]!;
}

function box(e: Entities): Face {
  pushPull(e, square(e), 1000);
  return [...e.faces.values()].find((f) => f.normal.z > 0.5)!;
}

/** A 24-segment circle face centred at `cx` on red, away from anything else. */
function circle(e: Entities, cx = 5000, r = 500, n = 24): Face {
  const points = Array.from({ length: n }, (_, i) =>
    P(cx + r * Math.cos((i / n) * Math.PI * 2), r * Math.sin((i / n) * Math.PI * 2)),
  );
  const center = P(cx, 0);
  addPolyline(e, points, { closed: true, curve: { kind: 'circle', center, normal: P(0, 0, 1), radius: r } });
  return [...e.faces.values()].find((f) => f.outer.length === n)!;
}

const loop = (vs: readonly { id: number; position: Vector3 }[]) => vs.map((v) => [v.id, ...v.position.toArray()]);

/** Everything about a face that a copy must keep, by id. */
function faceData(f: Face) {
  return {
    id: f.id,
    outer: loop(f.outer),
    inner: f.inner.map(loop),
    normal: f.normal.toArray(),
    front: f.frontMaterial,
    back: f.backMaterial,
  };
}

function edgeData(e: Entities, id: number) {
  const edge = e.edges.get(id)!;
  return [edge.id, edge.start.id, edge.end.id, edge.soft, edge.hidden, edge.curveId ?? null];
}

const facesOf = (e: Entities, ids?: Iterable<number>) =>
  [...(ids ?? e.faces.keys())].sort((a, b) => a - b).map((id) => faceData(e.faces.get(id)!));
const edgesOf = (e: Entities, ids?: Iterable<number>) =>
  [...(ids ?? e.edges.keys())].sort((a, b) => a - b).map((id) => edgeData(e, id));

describe('copyRegion', () => {
  it('copies faces, their edges, loose edges, vertices and curves under their own ids', () => {
    const e = new Model().root;
    const top = box(e);
    const red = e.addMaterial('Red', '#ff0000');
    e.setFaceMaterials(top, red.id, undefined);
    const side = [...e.faces.values()].find((f) => f.normal.x > 0.5)!;
    const [soft, hidden] = [...top.vertexSet()].flatMap((v) => [...v.edges]).filter((x) => x.faces.size === 2);
    e.setEdgeFlags(soft!, true, false);
    e.setEdgeFlags(hidden!, false, true);
    const loose = addEdge(e, P(2000, 0), P(3000, 0)).edges[0]!;
    circle(e);
    const disc = [...e.faces.values()].find((f) => f.outer.length === 24)!;
    const curveId = [...e.edges.values()].find((x) => x.curveId)!.curveId!;

    const revision = e.revision;
    e.takeChanges();
    const copy = copyRegion(e, [top, side, disc], [loose]);

    expect(e.revision).toBe(revision);
    expect(e.takeChanges().isEmpty).toBe(true);
    expect(facesOf(copy)).toEqual(facesOf(e, [top.id, side.id, disc.id]));
    expect(edgesOf(copy)).toEqual(edgesOf(e, copy.edges.keys()));
    expect(copy.edges.has(loose.id)).toBe(true);
    expect(copy.edges.size).toBe(4 + 3 + 24 + 1); // top, the side's other three, the disc, the loose line
    expect(copy.curves.get(curveId)).toEqual(e.curves.get(curveId));
    expect(copy.registry).toBe(e.registry);
    expect(copy.registry.materials.get(red.id)).toBe(red);
    expect(copy.firstFreeId).toBe(e.firstFreeId);
  });

  it('keeps a face with a hole', () => {
    const e = new Model().root;
    const top = box(e);
    offset(e, { kind: 'face', face: top }, -200);
    const ring = [...e.faces.values()].find((f) => f.inner.length === 1)!;
    const copy = copyRegion(e, [ring]);
    expect(facesOf(copy)).toEqual(facesOf(e, [ring.id]));
    expect(copy.edges.size).toBe(8);
  });

  it('is never recorded, inside a command or outside one', () => {
    const model = new Model();
    const history = new History(model);
    history.run('Box', (e) => void box(e));
    const top = [...model.root.faces.values()].find((f) => f.normal.z > 0.5)!;

    copyRegion(model.root, [top]);
    expect(history.undoLabel).toBe('Box');
    // A command that only builds a copy changes nothing, so it is not a step.
    expect(history.run('Copy', (e) => void copyRegion(e, [e.faces.get(top.id)!]))).toBe(false);
    expect(history.undoLabel).toBe('Box');
    // Built inside a real edit, the copy does not join its step: undo and redo touch the model only.
    let copy: Entities | null = null;
    history.run('Erase', (e) => {
      copy = copyRegion(e, [e.faces.get(top.id)!]);
      e.removeFace(e.faces.get(top.id)!);
    });
    expect(model.registry.session).toBeNull();
    history.undo();
    expect(model.root.faces.has(top.id)).toBe(true);
    expect(copy!.faces.size).toBe(1);
    history.redo();
    expect(copy!.faces.size).toBe(1);
  });
});

describe('pushRegion', () => {
  /**
   * Pushes `face` in the model and in a copy of its region, and checks the copy ends with exactly
   * the model's faces and edges that are new or were in the region.
   */
  function samePush(e: Entities, face: Face, distance: number, keepOriginal = false): void {
    const region = pushRegion(face);
    const copy = copyRegion(e, region.faces, region.edges);
    const outsideFaces = new Set([...e.faces.keys()].filter((id) => !copy.faces.has(id)));
    const outsideEdges = new Set([...e.edges.keys()].filter((id) => !copy.edges.has(id)));
    const faceId = face.id;

    pushPull(e, face, distance, { keepOriginal });
    pushPull(copy, copy.faces.get(faceId)!, distance, { keepOriginal });

    const faces = [...e.faces.keys()].filter((id) => !outsideFaces.has(id));
    const edges = [...e.edges.keys()].filter((id) => !outsideEdges.has(id));
    expect(facesOf(copy)).toEqual(facesOf(e, faces));
    expect(edgesOf(copy)).toEqual(edgesOf(e, edges));
  }

  it('holds the face, the faces at its vertices and the edges at its vertices', () => {
    const e = new Model().root;
    const top = box(e);
    const region = pushRegion(top);
    expect(region.faces).toHaveLength(5); // the top and the four sides, not the bottom
    expect(region.edges).toHaveLength(8); // the top's four and the four vertical ones
  });

  it('a sheet pulled up', () => {
    const e = new Model().root;
    samePush(e, square(e), 600);
  });

  it('a box top pushed down', () => {
    const e = new Model().root;
    samePush(e, box(e), -250);
  });

  it('a box top pulled with a new starting face', () => {
    const e = new Model().root;
    samePush(e, box(e), 400, true);
  });

  it('a circle face, with soft side edges', () => {
    const e = new Model().root;
    const disc = circle(e);
    samePush(e, disc, 1000);
    expect([...e.edges.values()].filter((x) => x.soft)).toHaveLength(24);
  });
});
