import { Box3, type BufferAttribute, Group, LineSegments, Matrix4, Mesh, type Object3D, type Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import type { Face } from '../src/core/Face';
import { addEdge } from '../src/core/ops/addEdge';
import { makeComponent, placeInstance } from '../src/core/ops/component';
import { makeGroup } from '../src/core/ops/group';
import { pushPull } from '../src/core/ops/pushPull';
import { copyRegion } from '../src/core/ops/region';
import { thresholdsFor } from '../src/input/thresholds';
import type { ModifierState, ToolPointerEvent } from '../src/input/types';
import type { ContainerGeometry } from '../src/render/ContainerGeometry';
import type { InferenceResult } from '../src/render/InferenceEngine';
import { ModelRenderer } from '../src/render/ModelRenderer';
import { MoveTool } from '../src/tools/MoveTool';
import { RotateTool } from '../src/tools/RotateTool';
import { ScaleTool } from '../src/tools/ScaleTool';
import { applyTransform, transformPreview, type TransformSource } from '../src/tools/transformUtils';
import { NO_MODIFIERS, P, World } from './helpers';

const T = (x: number, y = 0, z = 0) => new Matrix4().makeTranslation(x, y, z);

function square(e: Entities, x = 0, size = 1000): void {
  addEdge(e, P(x, 0), P(x + size, 0));
  addEdge(e, P(x + size, 0), P(x + size, size));
  addEdge(e, P(x + size, size), P(x, size));
  addEdge(e, P(x, size), P(x, 0));
}

/** A 1 m box on the ground at the origin; returns its top face. */
function box(w: World): Face {
  w.history.run('Box', (e) => {
    square(e);
    pushPull(e, [...e.faces.values()][0]!, 1000);
  });
  return w.faces.find((f) => f.normal.z > 0.5)!;
}

const topOf = (e: Entities) => [...e.faces.values()].find((f) => f.normal.z > 0.5)!;

/** The groups a live preview put in the scene: part holders and node copies. */
function previewObjects(w: World): Object3D[] {
  const out: Object3D[] = [];
  w.renderer.object.traverse((o) => {
    if (o.userData.livePreview) out.push(o);
  });
  return out;
}

/** The world bounds of an object's drawn face meshes. */
function worldBox(o: Object3D): Box3 {
  // From the top, as a render does: `updateWorldMatrix` does not refresh parents that set their matrix directly.
  let top = o;
  while (top.parent) top = top.parent;
  top.updateMatrixWorld(true);
  const box = new Box3();
  o.traverse((m) => {
    if (m instanceof Mesh && m.userData.kind) box.expandByObject(m);
  });
  return box;
}

/** Where each drawn face mesh of nested containers sits in the world (x, y, z of its node). */
function nodePositions(w: World): number[][] {
  w.renderer.object.updateMatrixWorld(true);
  const out: number[][] = [];
  w.renderer.object.children[1]!.traverse((o) => {
    if (o instanceof Mesh && o.userData.kind === 'faces' && !hasPreviewAncestor(o))
      out.push(o.matrixWorld.elements.slice(12, 15).map((v) => Math.round(v)));
  });
  return out.sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
}

function hasPreviewAncestor(o: Object3D): boolean {
  for (let p = o.parent; p; p = p.parent) if (p.userData.livePreview) return true;
  return false;
}

/**
 * Everything the display draws, as text: each drawn mesh and line's kind, world matrix and
 * attribute bytes, sorted so chunk order does not count.
 */
function picture(renderer: ModelRenderer): string[] {
  renderer.object.updateMatrixWorld(true);
  const out: string[] = [];
  renderer.object.traverse((o) => {
    if (!(o instanceof Mesh || o instanceof LineSegments)) return;
    const attributes = Object.entries(o.geometry.attributes)
      .filter(([name]) => name !== 'normal')
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, a]) => `${name}:${Array.from((a as BufferAttribute).array).join(',')}`);
    const index = o.geometry.index ? Array.from(o.geometry.index.array).join(',') : '';
    out.push(
      [
        o.type,
        o.userData.kind ?? '',
        o.visible,
        o.matrixWorld.elements.map((v) => v.toFixed(3)).join(','),
        index,
        ...attributes,
      ].join('|'),
    );
  });
  return out.sort();
}

describe('live edit preview: display', () => {
  it('draws a part placed by a matrix, with the model geometry it replaces hidden', () => {
    const w = new World('iso');
    const top = box(w);
    const edges = [...top.vertexSet()].flatMap((v) => [...v.edges]);
    w.renderer.preview.show({
      hiddenFaces: [top.id],
      hiddenEdges: edges.map((e) => e.id),
      parts: [{ entities: copyRegion(w.model.root, [top]), matrix: T(0, 0, 500) }],
    });
    expect(w.renderer.preview.showing).toBe(true);
    const [holder, ...more] = previewObjects(w);
    expect(more).toHaveLength(0);
    const b = worldBox(holder!);
    expect(b.min.toArray().map(Math.round)).toEqual([0, 0, 1500]);
    expect(b.max.toArray().map(Math.round)).toEqual([1000, 1000, 1500]);

    w.renderer.preview.placePart(0, T(2000, 0, 0));
    const moved = worldBox(holder!);
    expect(moved.min.toArray().map(Math.round)).toEqual([2000, 0, 1000]);
    // The model is untouched.
    expect(topOf(w.model.root).outer.map((v) => v.position.z)).toEqual([1000, 1000, 1000, 1000]);
  });

  it('is never picked: its meshes are not among the face meshes', () => {
    const w = new World('iso');
    const top = box(w);
    const before = w.renderer.faceMeshes.length;
    w.renderer.preview.show({ parts: [{ entities: copyRegion(w.model.root, [top]), matrix: T(3000) }] });
    const picked = new Set(w.renderer.faceMeshes.map((m) => m.geometry));
    expect(w.renderer.faceMeshes).toHaveLength(before);
    const drawn: Mesh[] = [];
    previewObjects(w)[0]!.traverse((o) => {
      if (o instanceof Mesh) drawn.push(o);
    });
    expect(drawn.length).toBeGreaterThan(0);
    for (const mesh of drawn) expect(picked.has(mesh.geometry)).toBe(false);
    // Nor through the attributes it shares: no pick mesh is built over its buffers.
    const positions = new Set(w.renderer.faceMeshes.map((m) => m.geometry.getAttribute('position')));
    for (const mesh of drawn) expect(positions.has(mesh.geometry.getAttribute('position'))).toBe(false);
  });

  it('editing one of two instances of a component shows the part in both, each by its own transform', () => {
    const w = new World('iso');
    box(w);
    let first = 0;
    let definition = 0;
    w.history.run('Make Component', (e) => {
      const i = makeComponent(e, e.edges.values(), e.faces.values())!;
      first = i.id;
      definition = i.definition;
      placeInstance(e, i.definition, T(3000));
    });
    w.model.setContext([first]);
    const inside = w.model.registry.definitions.get(definition)!.entities;
    const top = topOf(inside);
    w.renderer.preview.show({
      hiddenFaces: [top.id],
      parts: [{ entities: copyRegion(inside, [top]), matrix: T(0, 0, 500) }],
    });
    const boxes = previewObjects(w)
      .map((o) => worldBox(o).min.toArray().map(Math.round))
      .sort((a, b) => a[0]! - b[0]!);
    expect(boxes).toEqual([
      [0, 0, 1500],
      [3000, 0, 1500],
    ]);
  });

  it('moves a group by a matrix in front of its transform, and clear puts it back', () => {
    const w = new World('iso');
    let id = 0;
    w.history.run('Group', (e) => {
      const group = e.addGroup(T(2000));
      square(group.entities);
      id = group.id;
    });
    expect(nodePositions(w)).toEqual([[2000, 0, 0]]);
    w.renderer.preview.show({ nodes: [{ id, matrix: T(0, 1000) }] });
    expect(nodePositions(w)).toEqual([[2000, 1000, 0]]);
    w.renderer.preview.placeNode(0, new Matrix4().makeRotationZ(Math.PI / 2));
    expect(nodePositions(w)).toEqual([[0, 2000, 0]]);
    w.renderer.preview.clear();
    expect(nodePositions(w)).toEqual([[2000, 0, 0]]);
    expect(w.renderer.preview.showing).toBe(false);
  });

  it('a copied group is drawn a second time and the original stays', () => {
    const w = new World('iso');
    let id = 0;
    w.history.run('Group', (e) => {
      const group = e.addGroup(T(2000));
      square(group.entities);
      id = group.id;
    });
    w.renderer.preview.show({ nodes: [{ id, matrix: T(0, 1000), copy: true }] });
    const [copy] = previewObjects(w);
    expect(worldBox(copy!).min.toArray().map(Math.round)).toEqual([2000, 1000, 0]);
    expect(nodePositions(w)).toEqual([[2000, 0, 0]]);
    w.renderer.preview.placeNode(0, T(0, 3000));
    expect(worldBox(copy!).min.toArray().map(Math.round)).toEqual([2000, 3000, 0]);
    w.renderer.preview.clear();
    expect(previewObjects(w)).toHaveLength(0);
  });

  it('a rebuilt part draws its scratch container as it is now', () => {
    const w = new World('iso');
    const top = box(w);
    const part = copyRegion(w.model.root, [top]);
    w.renderer.preview.show({ parts: [{ entities: part }] });
    const corner = [...part.vertices.values()][0]!;
    part.moveVertex(corner, corner.position.clone().setZ(1800));
    w.renderer.preview.rebuildPart(0);
    expect(Math.round(worldBox(previewObjects(w)[0]!).max.z)).toBe(1800);
  });

  it('stays drawn when the tree is rebuilt during the preview (a group selected)', () => {
    const w = new World('iso');
    const top = box(w);
    let id = 0;
    w.history.run('Group', (e) => {
      const group = e.addGroup(T(3000));
      square(group.entities);
      id = group.id;
    });
    w.renderer.preview.show({
      parts: [{ entities: copyRegion(w.model.root, [w.model.root.faces.get(top.id)!]), matrix: T(0, 0, 500) }],
      nodes: [{ id, matrix: T(0, 1000) }],
    });
    w.selection.set([], [], [id]);
    expect(previewObjects(w)).toHaveLength(1);
    expect(nodePositions(w)).toEqual([[3000, 1000, 0]]);
  });

  it('clear leaves the scene graph exactly as before the preview', () => {
    const w = new World('iso');
    const top = box(w);
    let id = 0;
    w.history.run('Group', (e) => {
      const group = e.addGroup(T(3000));
      square(group.entities);
      id = group.id;
    });
    w.selection.set([], [top.id]);
    const before = picture(w.renderer);
    const edges = [...top.vertexSet()].flatMap((v) => [...v.edges]);
    w.renderer.preview.show({
      hiddenFaces: [top.id],
      hiddenEdges: edges.map((e) => e.id),
      parts: [{ entities: copyRegion(w.model.root, [w.model.root.faces.get(top.id)!]), matrix: T(0, 0, 500) }],
      nodes: [
        { id, matrix: T(0, 1000) },
        { id, matrix: T(0, 2000), copy: true },
      ],
    });
    expect(picture(w.renderer)).not.toEqual(before);
    w.renderer.preview.clear();
    expect(picture(w.renderer)).toEqual(before);
    expect(w.renderer.object.children.some((o) => o instanceof Group && o.userData.livePreview)).toBe(false);
  });
});

describe('live edit preview: model changes', () => {
  it('an edit committed while a preview shows clears it, marks it stale, and the display equals a fresh render', () => {
    const w = new World('iso');
    const top = box(w);
    const edges = [...top.vertexSet()].flatMap((v) => [...v.edges]);
    w.renderer.preview.show({
      hiddenFaces: [top.id],
      hiddenEdges: edges.map((e) => e.id),
      parts: [{ entities: copyRegion(w.model.root, [top]), matrix: T(0, 0, 500) }],
    });
    w.history.run('Square', (e) => square(e, 3000));
    expect(w.renderer.preview.showing).toBe(false);
    expect(w.renderer.preview.stale).toBe(true);
    const fresh = new ModelRenderer(w.model, w.selection, w.hover, () => {});
    expect(picture(w.renderer)).toEqual(picture(fresh));

    // The next show draws a preview again, from the model as it is now.
    w.renderer.preview.show({ hiddenFaces: [top.id], parts: [{ entities: copyRegion(w.model.root, [top]) }] });
    expect(w.renderer.preview.stale).toBe(false);
    expect(previewObjects(w)).toHaveLength(1);
    w.renderer.preview.clear();
    expect(picture(w.renderer)).toEqual(picture(fresh));
  });

  it('an undo while a preview shows clears it too', () => {
    const w = new World('iso');
    const top = box(w);
    w.history.run('Square', (e) => square(e, 3000));
    w.renderer.preview.show({ hiddenFaces: [top.id], parts: [{ entities: copyRegion(w.model.root, [top]) }] });
    w.history.undo();
    expect(w.renderer.preview.stale).toBe(true);
    expect(previewObjects(w)).toHaveLength(0);
    expect(picture(w.renderer)).toEqual(picture(new ModelRenderer(w.model, w.selection, w.hover, () => {})));
  });

  it('clear after a commit leaves nothing stale', () => {
    const w = new World('iso');
    const top = box(w);
    w.renderer.preview.show({ hiddenFaces: [top.id], parts: [{ entities: copyRegion(w.model.root, [top]) }] });
    w.history.run('Square', (e) => square(e, 3000));
    w.renderer.preview.clear();
    expect(w.renderer.preview.stale).toBe(false);
  });
});

// ------------------------------------------------------------------ transforms

/** A transform source of loose geometry: the given faces and edges and their vertices. */
function looseSource(
  faces: Face[],
  edges: { id: number; start: { id: number }; end: { id: number } }[] = [],
): TransformSource {
  const vertexIds = new Set<number>();
  for (const face of faces) for (const v of face.vertexSet()) vertexIds.add(v.id);
  for (const edge of edges) vertexIds.add(edge.start.id).add(edge.end.id);
  return {
    vertexIds: [...vertexIds],
    edgeIds: edges.map((e) => e.id),
    faceIds: faces.map((f) => f.id),
    groupIds: [],
    instanceIds: [],
  };
}

const ids = (map: Map<number, unknown> | undefined) => [...(map?.keys() ?? [])].sort((a, b) => a - b);
const sorted = (values: Iterable<number>) => [...values].sort((a, b) => a - b);

/** The top front edge of the box: along red at y = 0, z = 1000. */
const topFrontEdge = (w: World) =>
  w.edges.find(
    (e) =>
      e.start.position.y === 0 && e.end.position.y === 0 && e.start.position.z === 1000 && e.end.position.z === 1000,
  )!;

describe('transform preview builder', () => {
  it('a selected face: the face is rigid, the faces around it stretch', () => {
    const w = new World('iso');
    const top = box(w);
    const preview = transformPreview(w.model.root, looseSource([top]), false)!;
    const sides = w.faces.filter((f) => Math.abs(f.normal.z) < 0.5);
    expect(ids(preview.rigid?.faces)).toEqual([top.id]);
    expect(ids(preview.rigid?.edges)).toHaveLength(4);
    expect(ids(preview.stretch?.faces)).toEqual(sorted(sides.map((f) => f.id)));
    // Everything the parts draw is hidden in the model: 5 faces, and all 12 edges (the bottom ones are
    // edges of the stretched sides, drawn in place by the stretch part).
    expect(sorted(preview.spec.hiddenFaces!)).toEqual(sorted([top.id, ...sides.map((f) => f.id)]));
    expect(new Set(preview.spec.hiddenEdges!).size).toBe(12);
    expect(preview.spec.nodes).toEqual([]);
  });

  it('an edge of a box: only the edge is rigid, the four faces at its ends stretch', () => {
    const w = new World('iso');
    box(w);
    const edge = topFrontEdge(w);
    const preview = transformPreview(w.model.root, looseSource([], [edge]), false)!;
    expect(preview.rigid?.faces.size).toBe(0);
    expect(ids(preview.rigid?.edges)).toEqual([edge.id]);
    const atEnds = w.faces.filter((f) => f.vertexSet().has(edge.start) || f.vertexSet().has(edge.end));
    expect(ids(preview.stretch?.faces)).toEqual(sorted(atEnds.map((f) => f.id)));
    expect(atEnds).toHaveLength(4);
  });

  it('a whole box is all rigid', () => {
    const w = new World('iso');
    box(w);
    const preview = transformPreview(w.model.root, looseSource(w.faces), false)!;
    expect(preview.rigid?.faces.size).toBe(6);
    expect(preview.rigid?.edges.size).toBe(12);
    expect(preview.stretch).toBeNull();
  });

  it('copy mode hides nothing and copies only the selection', () => {
    const w = new World('iso');
    const top = box(w);
    const preview = transformPreview(w.model.root, looseSource([top]), true)!;
    expect([...preview.spec.hiddenFaces!]).toEqual([]);
    expect([...preview.spec.hiddenEdges!]).toEqual([]);
    expect(ids(preview.rigid?.faces)).toEqual([top.id]);
    expect(preview.stretch).toBeNull();
  });

  it('a selection over the limit has no live preview; groups do not count', () => {
    const w = new World('iso');
    box(w);
    expect(transformPreview(w.model.root, looseSource(w.faces), false, 5)).toBeNull();
    expect(transformPreview(w.model.root, looseSource(w.faces), true, 5)).toBeNull();
    expect(transformPreview(w.model.root, looseSource(w.faces), false, 6)).not.toBeNull();
    let id = 0;
    w.history.run('Group', (e) => {
      const group = e.addGroup(T(3000));
      square(group.entities);
      id = group.id;
    });
    const group = { vertexIds: [], edgeIds: [], faceIds: [], groupIds: [id], instanceIds: [] };
    expect(transformPreview(w.model.root, group, false, 0)?.spec.nodes).toHaveLength(1);
  });

  it('each update stretches the stretch part as the commit would, with refitted planes', () => {
    const w = new World('iso');
    const top = box(w);
    const edge = topFrontEdge(w);
    const preview = transformPreview(w.model.root, looseSource([], [edge]), false)!;
    w.renderer.preview.show(preview.spec);
    preview.update(w.renderer.preview, T(0, 0, 500));
    const stretchedTop = preview.stretch!.faces.get(top.id)!;
    expect(stretchedTop.outer.map((v) => v.position.z).sort()).toEqual([1000, 1000, 1500, 1500]);
    // The top is tilted now: its plane follows (else it would be drawn flattened onto the old one).
    expect(stretchedTop.normal.z).toBeCloseTo(Math.cos(Math.atan(0.5)), 6);
    expect(stretchedTop.normal.y).toBeCloseTo(Math.sin(Math.atan(0.5)), 6);
    // A second update starts from the original positions again.
    preview.update(w.renderer.preview, T(0, 0, 200));
    const again = preview.stretch!.faces.get(top.id)!;
    expect(again.outer.map((v) => v.position.z).sort()).toEqual([1000, 1000, 1200, 1200]);
    // The model never moved.
    expect(w.model.root.faces.get(top.id)!.outer.map((v) => v.position.z)).toEqual([1000, 1000, 1000, 1000]);
  });

  it('a twisted face is previewed folded into the triangles the commit makes', () => {
    const w = new World('iso');
    const top = box(w);
    const source = looseSource([top]);
    const turn = new Matrix4()
      .makeTranslation(500, 500, 0)
      .multiply(new Matrix4().makeRotationZ(Math.PI / 4))
      .multiply(new Matrix4().makeTranslation(-500, -500, 0));
    const preview = transformPreview(w.model.root, source, false)!;
    w.renderer.preview.show(preview.spec);
    preview.update(w.renderer.preview, turn);
    w.renderer.preview.clear();
    w.history.run('Rotate', (e) => applyTransform(e, source, [turn], { copy: false, sections: 'turn' }));

    /** Each face as its rounded corners and normal, in a stable order. */
    const shape = (faces: Iterable<Face>) =>
      [...faces]
        .map((f) =>
          JSON.stringify([
            f.outer.map((v) => v.position.toArray().map((x) => Math.round(x))).sort(),
            f.normal.toArray().map((x) => Math.round(x * 1000)),
          ]),
        )
        .sort();
    const drawn = [...preview.stretch!.faces.values()];
    expect(drawn).toHaveLength(8); // four twisted sides, two triangles each
    const committed = w.faces.filter((f) => Math.abs(f.normal.z) < 0.99);
    expect(shape(drawn)).toEqual(shape(committed));
  });
});

/** A pointer event at an exact model point (the inference result), for tools driven without the screen. */
function at(
  w: World,
  type: ToolPointerEvent['type'],
  point: Vector3,
  modifiers: Partial<ModifierState> = {},
): ToolPointerEvent {
  const { x, y } = w.px(point);
  return {
    type,
    x,
    y,
    pointerType: 'mouse',
    pressed: type === 'down',
    dragged: false,
    clickCount: type === 'down' ? 1 : 0,
    modifiers: { ...NO_MODIFIERS, ...modifiers },
    thresholds: thresholdsFor('mouse'),
    time: w.now,
    pick: null,
    inference: { point: point.clone() } as InferenceResult,
  };
}

/** What the live preview draws now: the model faces and edges it hides, and its parts' containers. */
function shown(w: World): { faces: number[]; edges: number[]; parts: Entities[] } {
  const r = w.renderer as unknown as {
    rootGeometry: { suppressedFaces: Set<number>; suppressedEdges: Set<number> };
    live: { parts: { geometry: ContainerGeometry }[] } | null;
  };
  return {
    faces: sorted(r.rootGeometry.suppressedFaces),
    edges: sorted(r.rootGeometry.suppressedEdges),
    parts: r.live?.parts.map((p) => p.geometry.entities) ?? [],
  };
}

const rounded = (b: Box3) => [...b.min.toArray(), ...b.max.toArray()].map((v) => Math.round(v) + 0);

describe('transform tools preview the real geometry', () => {
  it('move a painted group: the group is drawn 2 m along red, and not at its old place', () => {
    const w = new World('iso');
    let id = 0;
    w.history.run('Group', (e) => {
      const red = e.addMaterial('Red', '#ff0000');
      const group = e.addGroup(new Matrix4());
      square(group.entities);
      group.material = red.id;
      id = group.id;
    });
    w.selection.set([], [], [id]);
    const tool = new MoveTool();
    w.use(tool);
    tool.onPointerDown(at(w, 'down', P(0, 0)));
    tool.onPointerMove(at(w, 'move', P(2000, 0)));
    expect(nodePositions(w)).toEqual([[2000, 0, 0]]);
    expect(w.overlay.segments).toEqual([]);
    expect(w.model.root.groups.get(id)!.transform.elements[12]).toBe(0);
    tool.onPointerDown(at(w, 'down', P(2000, 0)));
    expect(w.renderer.preview.showing).toBe(false);
    expect(w.model.root.groups.get(id)!.transform.elements[12]).toBe(2000);
    expect(nodePositions(w)).toEqual([[2000, 0, 0]]);
  });

  it('stretch a box live: the faces at a moved top edge stretch to it, and the box stays closed', () => {
    const w = new World('iso');
    box(w);
    const edge = topFrontEdge(w);
    w.selection.set([edge.id], []);
    const tool = new MoveTool();
    w.use(tool);
    tool.onPointerDown(at(w, 'down', P(0, 0, 1000)));
    tool.onPointerMove(at(w, 'move', P(0, 0, 1500)));
    const { faces, parts } = shown(w);
    const drawn = parts.flatMap((part) => [...part.faces.values()]);
    // Every face the model stops drawing is drawn by the preview: the box is closed.
    expect(sorted(drawn.map((f) => f.id))).toEqual(faces);
    const front = drawn.find((f) => f.normal.y < -0.99)!;
    expect(front.outer.map((v) => v.position.z).sort()).toEqual([0, 0, 1500, 1500]);
    const top = drawn.find((f) => f.normal.z > 0.5)!;
    expect(top.outer.map((v) => [v.position.y, v.position.z]).sort()).toEqual([
      [0, 1500],
      [0, 1500],
      [1000, 1000],
      [1000, 1000],
    ]);
    expect(w.faces.every((f) => f.outer.every((v) => v.position.z <= 1000))).toBe(true);
  });

  it('copy keeps the original: nothing is hidden and a copy follows the cursor', () => {
    const w = new World('iso');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    const face = w.faces[0]!;
    w.selection.set([], [face.id]);
    const tool = new MoveTool();
    w.use(tool);
    tool.onPointerDown(at(w, 'down', P(0, 0)));
    tool.onPointerMove(at(w, 'move', P(2000, 0), { copy: true }));
    expect(shown(w).faces).toEqual([]);
    expect(shown(w).edges).toEqual([]);
    const [holder] = previewObjects(w);
    expect(rounded(worldBox(holder!))).toEqual([2000, 0, 0, 3000, 1000, 0]);
    // Ctrl released: the preview becomes a move again.
    tool.onPointerMove(at(w, 'move', P(2000, 0)));
    expect(shown(w).faces).toEqual([face.id]);
  });

  it('rotate: the face is drawn turned 45° about the axis', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.selection.set([], [w.faces[0]!.id]);
    const tool = new RotateTool();
    w.use(tool);
    tool.onPointerDown(at(w, 'down', P(0, 0)));
    tool.onPointerDown(at(w, 'down', P(1000, 0)));
    tool.onPointerMove(at(w, 'move', P(1000, 1000)));
    expect(tool.vcbValue()).toBe('45.0°');
    const [holder] = previewObjects(w);
    expect(rounded(worldBox(holder!))).toEqual([-707, 0, 0, 707, 1414, 0]);
  });

  it('scale: a corner grip dragged to factor 2 draws the box 2 m each way about the anchor', () => {
    const w = new World('iso');
    box(w);
    w.selection.set(
      w.edges.map((e) => e.id),
      w.faces.map((f) => f.id),
    );
    const tool = new ScaleTool();
    w.use(tool);
    const anchor = w.picker.project(P(0, 0, 0))!;
    const handle = w.picker.project(P(1000, 1000, 1000))!;
    const grip = at(w, 'down', P(1000, 1000, 1000));
    tool.onPointerDown({ ...grip, x: handle.x, y: handle.y });
    tool.onPointerMove({
      ...at(w, 'move', P(0, 0)),
      x: anchor.x + 2 * (handle.x - anchor.x),
      y: anchor.y + 2 * (handle.y - anchor.y),
    });
    expect(Number(tool.vcbValue())).toBeCloseTo(2, 6);
    const [holder] = previewObjects(w);
    expect(rounded(worldBox(holder!))).toEqual([0, 0, 0, 2000, 2000, 2000]);
    expect(shown(w).faces).toHaveLength(6);
  });
});

describe('live previews of transforms leave the model alone', () => {
  it('a painted face moved 1 m along red is drawn there in its material; the model does not change until the commit', () => {
    const w = new World('iso');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.history.run('Paint', (e) => {
      const red = e.addMaterial('Red', '#ff0000');
      e.setFaceMaterials([...e.faces.values()][0]!, red.id, red.id);
    });
    const face = w.faces[0]!;
    const revision = w.model.root.revision;
    w.selection.set([], [face.id]);
    const tool = new MoveTool();
    w.use(tool);
    tool.onPointerDown(at(w, 'down', P(0, 0)));
    tool.onPointerMove(at(w, 'move', P(1000, 0)));
    expect(shown(w).faces).toEqual([face.id]);
    const part = shown(w).parts[0]!;
    expect(part.faces.get(face.id)!.frontMaterial).toBe(face.frontMaterial);
    expect(rounded(worldBox(previewObjects(w)[0]!))).toEqual([1000, 0, 0, 2000, 1000, 0]);
    expect(w.model.root.revision).toBe(revision);

    tool.onPointerDown(at(w, 'down', P(1000, 0)));
    expect(w.renderer.preview.showing).toBe(false);
    expect(w.renderer.preview.stale).toBe(false);
    // A new renderer paints the selection only once it changes: compare without one.
    w.selection.clear();
    expect(picture(w.renderer)).toEqual(picture(new ModelRenderer(w.model, w.selection, w.hover, () => {})));
  });

  it('Esc restores the picture and leaves nothing to undo', () => {
    const w = new World('iso');
    const top = box(w);
    w.selection.set([], [top.id]);
    const before = picture(w.renderer);
    const tool = new MoveTool();
    w.use(tool);
    tool.onPointerDown(at(w, 'down', P(0, 0, 1000)));
    tool.onPointerMove(at(w, 'move', P(0, 0, 1600)));
    expect(picture(w.renderer)).not.toEqual(before);
    tool.cancel();
    expect(picture(w.renderer)).toEqual(before);
    expect(w.history.undoLabel).toBe('Box');
  });

  it('picking does not find the moved geometry at the place it came from', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    const face = w.faces[0]!;
    w.selection.set([], [face.id]);
    const tool = new MoveTool();
    w.use(tool);
    tool.onPointerDown(at(w, 'down', P(0, 0)));
    tool.onPointerMove(at(w, 'move', P(1500, 0)));
    const old = w.px(P(300, 500));
    expect(w.picker.pick(old.x, old.y, 6, { vertices: false, edges: false, faces: true }).kind).toBe('none');
    const corner = w.px(P(1000, 1000));
    expect(w.picker.pick(corner.x, corner.y, 6, { vertices: true, edges: true, faces: true }).kind).toBe('none');
    // Nor where only the preview is drawn.
    const moved = w.px(P(2300, 500));
    expect(w.picker.pick(moved.x, moved.y, 6, { vertices: false, edges: false, faces: true })?.kind).toBe('none');
  });

  for (const kind of ['group', 'component'] as const) {
    it(`a moved ${kind} is not picked or snapped to at the place it came from`, () => {
      const w = new World('top');
      w.history.run('Square', (e) => {
        square(e);
        if (kind === 'component') makeComponent(e, e.edges.values(), e.faces.values());
        else makeGroup(e, [...e.edges.values()], [...e.faces.values()]);
      });
      const tool = new MoveTool();
      w.use(tool);
      const nodes = { vertices: true, edges: true, faces: true, nodes: true };
      const pickAt = (p: Vector3) => w.picker.pick(w.px(p).x, w.px(p).y, 6, nodes);
      expect(pickAt(P(300, 500)).kind).toBe('node');
      w.click(P(500, 500)); // the base point, on the face: nothing is selected, so this is what moves
      w.hoverAt(P(2500, 500));
      expect(w.renderer.preview.showing).toBe(true);
      // The face, a corner and an edge of the place it left, and the surface and corner snaps there.
      for (const old of [P(300, 500), P(0, 0), P(0, 300)]) {
        expect(pickAt(old).kind).toBe('none');
        expect(w.picker.foreignSnap(w.px(old).x, w.px(old).y, 6)).toBeNull();
        expect(w.picker.visibleSurface(w.px(old).x, w.px(old).y)).toBeNull();
      }
      tool.cancel();
      expect(pickAt(P(300, 500)).kind).toBe('node');
    });
  }

  it('a copied group is still picked where it is', () => {
    const w = new World('top');
    const group = w.model.root.addGroup(new Matrix4());
    square(group.entities);
    w.model.notify(w.model.root.takeChanges());
    const tool = new MoveTool();
    w.use(tool);
    w.click(P(500, 500));
    w.hoverAt(P(2500, 500), { copy: true });
    expect(w.renderer.preview.showing).toBe(true);
    const old = w.px(P(300, 500));
    expect(w.picker.pick(old.x, old.y, 6, { vertices: false, edges: false, faces: true, nodes: true }).kind).toBe(
      'node',
    );
  });

  it('a loose selection over the size limit is previewed as an outline, the faces drawn where they are', () => {
    const w = new World('iso');
    box(w);
    w.selection.set(
      w.edges.map((e) => e.id),
      w.faces.map((f) => f.id),
    );
    const tool = new MoveTool(5); // a 6-face box is over a 5-face limit
    w.use(tool);
    tool.onPointerDown(at(w, 'down', P(0, 0)));
    tool.onPointerMove(at(w, 'move', P(2000, 0)));
    expect(w.renderer.preview.showing).toBe(false);
    expect(shown(w).faces).toEqual([]);
    expect(w.overlay.segments).toHaveLength(12);
    expect(w.overlay.segments![0]![0].x).toBeGreaterThanOrEqual(2000);
  });

  it('a group over the size limit still moves live: a group moves by a matrix', () => {
    const w = new World('iso');
    let id = 0;
    w.history.run('Group', (e) => {
      const group = e.addGroup(new Matrix4());
      square(group.entities);
      pushPull(group.entities, [...group.entities.faces.values()][0]!, 1000);
      id = group.id;
    });
    w.selection.set([], [], [id]);
    const tool = new MoveTool(1);
    w.use(tool);
    tool.onPointerDown(at(w, 'down', P(0, 0)));
    tool.onPointerMove(at(w, 'move', P(0, 2000)));
    expect(w.renderer.preview.showing).toBe(true);
    expect(nodePositions(w)).toEqual([[0, 2000, 0]]);
    expect(w.overlay.segments).toEqual([]);
  });

  it('a model change during a move preview is followed: the next frame previews from the model as it is now', () => {
    const w = new World('iso');
    const top = box(w);
    w.selection.set([], [top.id]);
    const tool = new MoveTool();
    w.use(tool);
    tool.onPointerDown(at(w, 'down', P(0, 0, 1000)));
    tool.onPointerMove(at(w, 'move', P(0, 0, 1500)));
    w.history.run('Square', (e) => square(e, 3000)); // an assistant's edit
    expect(w.renderer.preview.stale).toBe(true);
    tool.onPointerMove(at(w, 'move', P(0, 0, 1600)));
    expect(w.renderer.preview.showing).toBe(true);
    expect(shown(w).faces).toContain(top.id);
  });
});
