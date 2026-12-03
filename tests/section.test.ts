import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { History } from '../src/commands/History';
import { Model } from '../src/core/Model';
import { restore, snapshot } from '../src/core/serialize';
import { Entities } from '../src/core/Entities';
import { addEdge } from '../src/core/ops/addEdge';
import { makeComponent, placeInstance } from '../src/core/ops/component';
import { explodeIds } from '../src/app/edits';
import { pushPull } from '../src/core/ops/pushPull';
import { type Segment, cutSegments } from '../src/core/ops/section';
import { SectionPlaneTool } from '../src/tools/SectionPlaneTool';
import { MoveTool } from '../src/tools/MoveTool';
import { RotateTool } from '../src/tools/RotateTool';
import { SelectTool } from '../src/tools/SelectTool';
import { World } from './helpers';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);

/** A box of `w` × `d` × `h` at (x, y) on the ground, drawn as a rectangle and pushed up. */
export function box(e: Entities, x: number, y: number, w: number, d: number, h: number): void {
  addEdge(e, P(x, y), P(x + w, y));
  addEdge(e, P(x + w, y), P(x + w, y + d));
  addEdge(e, P(x + w, y + d), P(x, y + d));
  addEdge(e, P(x, y + d), P(x, y));
  const base = [...e.faces.values()].find(
    (f) =>
      Math.abs(f.normal.z) > 0.99 &&
      f.outer.every(
        (v) =>
          v.position.z === 0 &&
          v.position.x >= x &&
          v.position.x <= x + w &&
          v.position.y >= y &&
          v.position.y <= y + d,
      ),
  )!;
  pushPull(e, base, base.normal.z > 0 ? h : -h);
}

/**
 * Joins segments end to end. Returns the closed loops they form (as point lists), or null
 * when some segment end is not shared by exactly one other segment.
 */
export function closedLoops(segments: readonly Segment[]): Vector3[][] | null {
  const key = (p: Vector3) =>
    p
      .toArray()
      .map((v) => Math.round(v * 1000))
      .join(',');
  const ends = new Map<string, number[]>();
  segments.forEach(([a, b], i) => {
    for (const p of [a, b]) ends.set(key(p), [...(ends.get(key(p)) ?? []), i]);
  });
  if ([...ends.values()].some((list) => list.length !== 2)) return null;
  const used = new Set<number>();
  const loops: Vector3[][] = [];
  for (let start = 0; start < segments.length; start++) {
    if (used.has(start)) continue;
    const loop: Vector3[] = [];
    let i = start;
    let at = segments[start]![0];
    while (!used.has(i)) {
      used.add(i);
      loop.push(at);
      const [a, b] = segments[i]!;
      at = key(a) === key(at) ? b : a;
      i = ends.get(key(at))!.find((j) => j !== i)!;
    }
    loops.push(loop);
  }
  return loops;
}

describe('section plane entity', () => {
  it('adds, moves and removes a plane, each one undo step', () => {
    const model = new Model();
    const history = new History(model);
    let id = 0;
    history.run('Section Plane', (e) => {
      id = e.addSection([0, 0, 1000], [0, 0, 2], 'Plan').id;
    });
    const plane = model.root.sections.get(id)!;
    expect(plane).toMatchObject({ origin: [0, 0, 1000], normal: [0, 0, 1], active: true, name: 'Plan' });

    history.run('Move', (e) => e.updateSection(id, { origin: [0, 0, 500] }));
    expect(model.root.sections.get(id)!.origin).toEqual([0, 0, 500]);
    history.undo();
    expect(model.root.sections.get(id)!.origin).toEqual([0, 0, 1000]);
    history.undo();
    expect(model.root.sections.size).toBe(0);
    history.redo();
    history.redo();
    expect(model.root.sections.get(id)!.origin).toEqual([0, 0, 500]);
    history.run('Erase', (e) => e.removeSection(id));
    expect(model.root.sections.size).toBe(0);
    history.undo();
    expect(model.root.sections.get(id)!.name).toBe('Plan');
  });

  it('keeps at most one active plane per container, and one undo restores the previous one', () => {
    const model = new Model();
    const history = new History(model);
    let first = 0;
    let second = 0;
    history.run('Section Plane', (e) => {
      first = e.addSection([0, 0, 0], [1, 0, 0]).id;
    });
    history.run('Section Plane', (e) => {
      second = e.addSection([0, 0, 0], [0, 1, 0]).id;
    });
    expect(model.root.sections.get(first)!.active).toBe(false);
    expect(model.root.activeSection?.id).toBe(second);

    history.run('Activate', (e) => e.updateSection(first, { active: true }));
    expect(model.root.sections.get(second)!.active).toBe(false);
    expect(model.root.activeSection?.id).toBe(first);
    history.undo();
    expect(model.root.activeSection?.id).toBe(second);
    expect(model.root.sections.get(first)!.active).toBe(false);
  });

  it('reports its changes and survives a snapshot round trip', () => {
    const model = new Model();
    const changes: number[] = [];
    model.onChange((c) => changes.push(...c.changedSections));
    const history = new History(model);
    history.run('Section Plane', (e) => void e.addSection([1, 2, 3], [0, 0, -1], 'Up', false));
    expect(changes).toHaveLength(1);

    const copy = new Entities(model.registry);
    restore(copy, snapshot(model.root));
    expect([...copy.sections.values()]).toEqual([...model.root.sections.values()]);
  });
});

describe('hidden section planes', () => {
  it('hides and shows in one undo step each, and keeps no `hidden` key while shown', () => {
    const model = new Model();
    const history = new History(model);
    let id = 0;
    history.run('Section Plane', (e) => {
      id = e.addSection([0, 0, 500], [0, 0, 1], 'Plan').id;
    });
    const plane = () => model.root.sections.get(id)!;
    expect('hidden' in plane()).toBe(false);

    history.run('Hide', (e) => e.updateSection(id, { hidden: true }));
    expect(plane()).toMatchObject({ hidden: true, active: true });
    history.undo();
    expect('hidden' in plane()).toBe(false);
    history.redo();
    expect(plane().hidden).toBe(true);

    history.run('Show', (e) => e.updateSection(id, { hidden: false }));
    expect('hidden' in plane()).toBe(false);
    history.undo();
    expect(plane().hidden).toBe(true);
    // Showing a shown plane changes nothing, so it adds no step.
    history.redo();
    expect(history.run('Show', (e) => e.updateSection(id, { hidden: false }))).toBe(false);
  });

  it('keeps the setting through a snapshot, and through erasing and undoing', () => {
    const model = new Model();
    const history = new History(model);
    let id = 0;
    history.run('Section Plane', (e) => {
      id = e.addSection([1, 2, 3], [0, 0, 1], 'Up', true, undefined, true).id;
    });
    const copy = new Entities(model.registry);
    restore(copy, snapshot(model.root));
    expect(copy.sections.get(id)).toEqual(model.root.sections.get(id));
    expect(copy.sections.get(id)!.hidden).toBe(true);
    history.run('Erase', (e) => e.removeSection(id));
    history.undo();
    expect(model.root.sections.get(id)!.hidden).toBe(true);
  });
});

describe('section plane names and copies', () => {
  const names = (e: Entities) => [...e.sections.values()].map((s) => s.name);

  /** A world with one plane at y = 500 facing -y, selected, ready to be moved. */
  function planeWorld(name: string, hidden = false): { w: World; id: number } {
    const w = new World('top');
    let id = 0;
    w.history.run('Section Plane', (e) => {
      id = e.addSection([500, 500, 0], [0, -1, 0], name, true, undefined, hidden).id;
    });
    w.selection.set([], [], [], [], [id]);
    return { w, id };
  }

  it('numbers new planes per container with the lowest free number', () => {
    const w = new World('iso');
    let groupId = 0;
    w.history.run('Box', (e) => box(e, 0, 0, 1000, 1000, 1000));
    w.history.run('Group', (e) => {
      const g = e.addGroup(new Matrix4().makeTranslation(2000, 0, 0), 'G');
      box(g.entities, 0, 0, 1000, 1000, 1000);
      groupId = g.id;
    });
    w.use(new SectionPlaneTool());
    w.click(P(500, 0, 500));
    w.history.run('Deactivate', (e) => e.updateSection(e.activeSection!.id, { active: false }));
    w.model.enter(groupId);
    for (let i = 0; i < 3; i++) {
      w.use(new SectionPlaneTool());
      w.click(P(2500, 0, 500));
      w.history.run('Deactivate', (e) => e.updateSection(e.activeSection!.id, { active: false }));
    }
    const inside = w.model.activeEntities;
    expect(names(inside)).toEqual(['Section 1', 'Section 2', 'Section 3']);
    expect(names(w.model.root)).toEqual(['Section 1']);
    // A freed number is used again.
    const second = [...inside.sections.values()][1]!.id;
    w.history.run('Erase', (e) => e.removeSection(second));
    w.use(new SectionPlaneTool());
    w.click(P(2500, 0, 500));
    expect(names(inside)).toEqual(['Section 1', 'Section 3', 'Section 2']);
  });

  it('names a copy made with Move like a new plane, and keeps it hidden and inactive', () => {
    const { w, id } = planeWorld('Section 1', true);
    w.history.run('Section Plane', (e) => void e.addSection([0, 900, 0], [0, -1, 0], 'Section 2', false));
    const move = new MoveTool();
    w.use(move);
    move.onAction({ type: 'toggleCopy' });
    w.click(P(3000, 3000, 0));
    expect(move.onVcbInput('0mm,-300mm,0mm')).toBe(true);
    expect(names(w.model.root)).toEqual(['Section 1', 'Section 2', 'Section 3']);
    const copy = [...w.model.root.sections.values()][2]!;
    expect(copy).toMatchObject({ hidden: true, active: false, origin: [500, 200, 0] });
    expect(w.model.root.sections.get(id)).toMatchObject({ name: 'Section 1', hidden: true, active: true });
  });

  it('gives each of a row of copies its own number, and the renamed original keeps its name', () => {
    const { w } = planeWorld('Plan');
    const move = new MoveTool();
    w.use(move);
    move.onAction({ type: 'toggleCopy' });
    w.click(P(3000, 3000, 0));
    expect(move.onVcbInput('0mm,-300mm,0mm')).toBe(true);
    expect(move.onVcbInput('3x')).toBe(true);
    expect(names(w.model.root)).toEqual(['Plan', 'Section 1', 'Section 2', 'Section 3']);
    for (const s of [...w.model.root.sections.values()].slice(1)) expect('hidden' in s).toBe(false);
  });

  it('names a copy made with Rotate like a new plane', () => {
    const { w } = planeWorld('Section 1');
    const rotate = new RotateTool();
    w.use(rotate);
    rotate.onAction({ type: 'toggleCopy' });
    w.click(P(3000, 3000, 0));
    w.click(P(4000, 3000, 0));
    expect(rotate.onVcbInput('90')).toBe(true);
    expect(names(w.model.root)).toEqual(['Section 1', 'Section 2']);
  });
});

describe('Explode and section planes', () => {
  /** A group with a hidden active plane, holding a group with a plane of its own. */
  function nested(e: Entities): number {
    const outer = e.addGroup(new Matrix4(), 'Outer');
    box(outer.entities, 0, 0, 1000, 1000, 1000);
    outer.entities.addSection([0, 0, 500], [0, 0, 1], 'Outer cut', true, undefined, true);
    const inner = outer.entities.addGroup(new Matrix4().makeTranslation(3000, 0, 0), 'Inner');
    box(inner.entities, 0, 0, 500, 500, 500);
    inner.entities.addSection([0, 0, 200], [0, 0, 1], 'Inner cut');
    return outer.id;
  }

  it('deletes the exploded group’s planes, keeps a nested group’s, and one undo brings them back', () => {
    const model = new Model();
    const history = new History(model);
    let id = 0;
    history.run('Group', (e) => {
      id = nested(e);
    });
    history.run('Explode', (e) => explodeIds(e, [{ kind: 'group', id }]));
    expect(model.root.sections.size).toBe(0);
    expect(model.root.faces.size).toBe(6);
    const inner = [...model.root.groups.values()].find((g) => g.name === 'Inner')!;
    expect([...inner.entities.sections.values()].map((s) => s.name)).toEqual(['Inner cut']);

    history.undo();
    const outer = [...model.root.groups.values()].find((g) => g.name === 'Outer')!;
    expect([...outer.entities.sections.values()]).toMatchObject([{ name: 'Outer cut', active: true, hidden: true }]);
  });

  it('leaves the other copies of a component their planes', () => {
    const model = new Model();
    const history = new History(model);
    let first = 0;
    let definition = 0;
    history.run('Component', (e) => {
      const id = nested(e);
      const component = makeComponent(e, [], [], 'C', [id])!;
      first = component.id;
      definition = component.definition;
      // The component holds the group; give the component a plane of its own too.
      e.registry.definitions.get(definition)!.entities.addSection([0, 0, 300], [0, 0, 1], 'Shared');
      placeInstance(e, definition, new Matrix4().makeTranslation(0, 5000, 0));
    });
    history.run('Explode', (e) => explodeIds(e, [{ kind: 'instance', id: first }]));
    expect(model.root.sections.size).toBe(0);
    const shared = model.registry.definitions.get(definition)!.entities;
    expect([...shared.sections.values()].map((s) => s.name)).toEqual(['Shared']);
  });
});

describe('cut segments', () => {
  it('a plane through the middle of a box cuts one closed rectangle', () => {
    const model = new Model();
    box(model.root, 0, 0, 2000, 1000, 3000);
    expect(model.root.faces.size).toBe(6);
    const segments = cutSegments(model.root, { origin: [0, 0, 1500], normal: [0, 0, 1] });
    expect(segments).toHaveLength(4);
    for (const [a, b] of segments) expect([a.z, b.z]).toEqual([1500, 1500]);
    const loops = closedLoops(segments)!;
    expect(loops).toHaveLength(1);
    const corners = loops[0]!.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).sort();
    expect(corners).toEqual(['0,0', '0,1000', '2000,0', '2000,1000']);
  });

  it('a tilted plane through a box also closes, and a plane that misses cuts nothing', () => {
    const model = new Model();
    box(model.root, 0, 0, 1000, 1000, 1000);
    const tilted = cutSegments(model.root, { origin: [500, 500, 500], normal: [1, 1, 1] });
    expect(closedLoops(tilted)).toHaveLength(1);
    expect(cutSegments(model.root, { origin: [0, 0, 5000], normal: [0, 0, 1] })).toHaveLength(0);
    // A plane lying on the top face does not cut it into a segment of its own.
    expect(
      cutSegments(model.root, { origin: [0, 0, 1000], normal: [0, 0, 1] }).every(
        ([a, b]) => a.z === 1000 && b.z === 1000,
      ),
    ).toBe(true);
  });
});

describe('Section Plane tool', () => {
  /** A 1 m box seen from the front-right (iso): its y = 0 wall faces the camera. */
  function boxWorld(): World {
    const w = new World('iso');
    w.history.run('Box', (e) => box(e, 0, 0, 1000, 1000, 1000));
    return w;
  }

  it('places a plane on the clicked wall, facing the viewer, as one undo step', () => {
    const w = boxWorld();
    const tool = new SectionPlaneTool();
    w.use(tool);
    w.hoverAt(P(500, 0, 500));
    expect(w.overlay.preview?.points).toHaveLength(4);
    w.click(P(500, 0, 500));
    const [plane] = [...w.model.root.sections.values()];
    expect(plane).toBeDefined();
    expect(Math.abs(plane!.origin[1])).toBeLessThan(1e-6);
    expect(plane!.normal.map((v) => Math.round(v) + 0)).toEqual([0, -1, 0]);
    expect(plane!.active).toBe(true);
    expect(w.selection.sections.has(plane!.id)).toBe(true);
    expect(w.history.undoLabel).toBe('Section Plane');
    w.history.undo();
    expect(w.model.root.sections.size).toBe(0);
  });

  it('places a plane on a face of a group or component, in the edited container, near its edges too', () => {
    for (const kind of ['group', 'component'] as const) {
      const w = new World('iso');
      let id = 0;
      w.history.run('Group', (e) => {
        const g = e.addGroup(new Matrix4().makeTranslation(2000, 0, 0), 'G');
        box(g.entities, 0, 0, 1000, 1000, 1000);
        id = g.id;
      });
      if (kind === 'component') w.history.run('Component', (e) => void makeComponent(e, [], [], 'C', [id]));
      w.use(new SectionPlaneTool());
      // The middle of the front wall, then a point within the pick radius of its top edge.
      for (const at of [P(2500, 0, 500), P(2500, 0, 995)]) {
        w.hoverAt(at);
        expect(w.overlay.preview?.points).toHaveLength(4);
        w.click(at);
        const plane = w.model.root.activeSection!;
        expect(plane.origin[1]).toBeCloseTo(0, 6);
        expect(plane.normal.map((v) => Math.round(v) + 0)).toEqual([0, -1, 0]);
        w.history.undo();
      }
    }
  });

  it('takes the group in front, not the face of the edited container behind it', () => {
    const w = boxWorld();
    w.history.run('Group', (e) => {
      const g = e.addGroup(new Matrix4().makeTranslation(0, -2000, 0), 'G');
      box(g.entities, 0, 0, 1000, 1000, 1000);
    });
    w.use(new SectionPlaneTool());
    w.click(P(500, -2000, 500));
    expect(w.model.root.activeSection!.origin[1]).toBeCloseTo(-2000, 6);
  });

  it('works by press-drag-release too, and a typed distance moves the new plane into the model', () => {
    const w = boxWorld();
    const tool = new SectionPlaneTool();
    w.use(tool);
    w.drag([P(200, 0, 200), P(500, 0, 500)]);
    expect(w.model.root.sections.size).toBe(1);
    expect(tool.onVcbInput('250mm')).toBe(true);
    const [plane] = [...w.model.root.sections.values()];
    expect(w.model.root.sections.size).toBe(1);
    expect(plane!.origin[1]).toBeCloseTo(250, 6);
    w.history.undo();
    expect(w.model.root.sections.size).toBe(0);
  });

  it('keeps one active plane per container: placing a second one deactivates the first', () => {
    const w = boxWorld();
    w.use(new SectionPlaneTool());
    w.click(P(500, 0, 500));
    w.click(P(1000, 500, 500));
    const planes = [...w.model.root.sections.values()];
    expect(planes).toHaveLength(2);
    expect(planes.map((p) => p.active)).toEqual([false, true]);
    expect(planes[1]!.normal.map((v) => Math.round(v) + 0)).toEqual([1, 0, 0]);
  });

  it('is selected by its border and moved along its normal with Move', () => {
    const w = boxWorld();
    let id = 0;
    w.history.run('Section Plane', (e) => {
      id = e.addSection([0, 500, 0], [0, -1, 0]).id;
    });
    const select = new SelectTool();
    w.use(select);
    const corner = w.renderer.sectionOutline(id)[0]!;
    const next = w.renderer.sectionOutline(id)[1]!;
    const onBorder = corner.clone().lerp(next, 0.5);
    w.click(onBorder);
    expect([...w.selection.sections]).toEqual([id]);

    const move = new MoveTool();
    w.use(move);
    w.click(onBorder);
    // Only the part of the move along the normal counts: x and z are dropped.
    expect(move.onVcbInput('100mm,-300mm,50mm')).toBe(true);
    expect(w.model.root.sections.get(id)!.origin).toEqual([0, 200, 0]);
    w.history.undo();
    expect(w.model.root.sections.get(id)!.origin).toEqual([0, 500, 0]);
  });

  it('turns with Rotate', () => {
    const w = boxWorld();
    let id = 0;
    w.history.run('Section Plane', (e) => {
      id = e.addSection([500, 500, 0], [0, -1, 0]).id;
    });
    w.selection.set([], [], [], [], [id]);
    const rotate = new RotateTool();
    w.use(rotate);
    // Centre on open ground (axis Z), away from the box.
    w.click(P(3000, 3000, 0));
    w.click(P(4000, 3000, 0));
    expect(rotate.onVcbInput('90')).toBe(true);
    const plane = w.model.root.sections.get(id)!;
    expect(plane.normal.map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual([1, 0, 0]);
    expect(plane.origin.map((v) => Math.round(v) + 0)).toEqual([5500, 500, 0]);
  });
});

describe('drawing a section', () => {
  const clipOf = (material: unknown) =>
    (material as { clippingPlanes: { normal: Vector3; constant: number }[] | null }).clippingPlanes ?? [];

  it('clips faces, painted faces and edges of the root, and drops the clipping when the plane goes inactive', () => {
    const w = new World('iso');
    w.history.run('Box', (e) => box(e, 0, 0, 1000, 1000, 1000));
    const red = [...w.model.registry.materials.values()].find((m) => m.name === 'Red')!;
    w.history.run('Paint', (e) => e.setFaceMaterials([...e.faces.values()][0]!, red.id, red.id));
    let id = 0;
    w.history.run('Section Plane', (e) => {
      id = e.addSection([0, 0, 500], [0, 0, 1]).id;
    });
    const drawn = w.renderer.object.children[0]!.children as unknown as {
      material: unknown;
      userData: { kind?: string };
    }[];
    const kinds = new Set(drawn.map((o) => o.userData.kind));
    expect(kinds).toContain('faces');
    expect(kinds).toContain('line');
    // The painted face (both sides) and the unpainted ones are all in the one double-sided mesh, and all clipped.
    const faces = drawn.find((o) => o.userData.kind === 'faces') as unknown as {
      geometry: { getAttribute(n: string): { array: ArrayLike<number> } };
    };
    expect(new Set(Array.from(faces.geometry.getAttribute('sides').array))).toEqual(new Set([0, 3]));
    for (const o of drawn) {
      const planes = clipOf(o.material);
      expect(planes).toHaveLength(1);
      // three keeps the side the plane's normal points to: here, below 500 mm.
      expect(planes[0]!.normal.z).toBeCloseTo(-1, 9);
      expect(planes[0]!.constant).toBeCloseTo(500, 9);
    }
    w.history.run('Deactivate', (e) => e.updateSection(id, { active: false }));
    for (const o of drawn) expect(clipOf(o.material)).toHaveLength(0);
  });

  it('clips the copies of a group with its parent plane and its own', () => {
    const w = new World('iso');
    let groupId = 0;
    w.history.run('Group', (e) => {
      const g = e.addGroup(new Matrix4().makeTranslation(2000, 0, 0), 'G');
      box(g.entities, 0, 0, 1000, 1000, 1000);
      groupId = g.id;
    });
    w.history.run('Section Plane', (e) => void e.addSection([0, 0, 800], [0, 0, 1]));
    w.history.run('Section Plane', (e) => void e.addSection([500, 0, 0], [1, 0, 0]), [groupId]);
    const meshes: { material: unknown; userData: { kind?: string } }[] = [];
    w.renderer.object.children[1]!.traverse((o) => {
      if (o.userData.kind) meshes.push(o as never);
    });
    expect(meshes.length).toBeGreaterThan(0);
    for (const m of meshes) {
      const planes = clipOf(m.material);
      expect(planes).toHaveLength(2);
      // The group's own plane, at x = 500 in the group, is at x = 2500 in the world.
      const own = planes.find((p) => Math.abs(p.normal.x) > 0.5)!;
      expect(own.normal.x).toBeCloseTo(-1, 9);
      expect(own.constant).toBeCloseTo(2500, 9);
    }
  });

  it('draws the plane as a filled rectangle with a border, in the selection colour when selected', () => {
    const w = new World('iso');
    w.history.run('Box', (e) => box(e, 0, 0, 1000, 1000, 1000));
    let id = 0;
    w.history.run('Section Plane', (e) => {
      id = e.addSection([0, 0, 500], [0, 0, 1]).id;
    });
    const looks = () => {
      const out: string[] = [];
      w.renderer.object.traverse((o) => {
        if (o.userData.sectionLook) out.push(o.userData.sectionLook as string);
      });
      return out;
    };
    expect(looks()).toEqual(['active']);
    w.selection.set([], [], [], [], [id]);
    expect(looks()).toEqual(['selected']);
    const corners = w.renderer.sectionOutline(id);
    expect(corners).toHaveLength(4);
    for (const c of corners) expect(c.z).toBeCloseTo(500, 9);
    w.renderer.setShowSectionPlanes(false);
    expect(looks()).toEqual([]);
  });

  /** The looks of the plane rectangles that are drawn, in the root and in groups. */
  const drawnPlanes = (w: World) => {
    const out: string[] = [];
    w.renderer.object.traverse((o) => {
      if (o.userData.sectionLook) out.push(o.userData.sectionLook as string);
    });
    return out;
  };

  it('draws no rectangle for a hidden plane, also selected, while it still cuts', () => {
    const w = new World('iso');
    let groupId = 0;
    let rootPlane = 0;
    let groupPlane = 0;
    w.history.run('Box', (e) => box(e, 0, 0, 1000, 1000, 1000));
    w.history.run('Group', (e) => {
      const g = e.addGroup(new Matrix4().makeTranslation(2000, 0, 0), 'G');
      box(g.entities, 0, 0, 1000, 1000, 1000);
      groupId = g.id;
    });
    w.history.run('Section Plane', (e) => {
      rootPlane = e.addSection([0, 0, 500], [0, 0, 1]).id;
    });
    w.history.run(
      'Section Plane',
      (e) => {
        groupPlane = e.addSection([0, 0, 250], [0, 0, 1]).id;
      },
      [groupId],
    );
    expect(drawnPlanes(w)).toHaveLength(2);
    const cuts = () => [...w.renderer.cutPositions];
    const clipping = () =>
      (
        w.renderer.object.children[0]!.children.find((o) => o.userData.kind === 'faces') as unknown as {
          material: { clippingPlanes: unknown[] | null };
        }
      ).material.clippingPlanes?.length;
    const before = cuts();
    expect(before.length).toBeGreaterThan(0);

    w.history.run('Hide', (e) => e.updateSection(rootPlane, { hidden: true }));
    expect(drawnPlanes(w)).toHaveLength(1);
    w.selection.set([], [], [], [], [rootPlane]);
    expect(drawnPlanes(w)).toEqual(['active']); // the group's: the selected, hidden one is not drawn
    expect(cuts()).toEqual(before);
    expect(clipping()).toBe(1);

    w.history.run('Hide', (e) => e.updateSection(groupPlane, { hidden: true }), [groupId]);
    expect(drawnPlanes(w)).toEqual([]);
    expect(cuts()).toEqual(before);

    w.history.run('Show', (e) => e.updateSection(rootPlane, { hidden: false }));
    expect(drawnPlanes(w)).toEqual(['selected']);
    // View → Section Planes hides every rectangle, and brings back only the shown ones.
    w.renderer.setShowSectionPlanes(false);
    expect(drawnPlanes(w)).toEqual([]);
    w.renderer.setShowSectionPlanes(true);
    expect(drawnPlanes(w)).toEqual(['selected']);
  });

  it('does not pick a hidden plane by its border, and does again once shown', () => {
    const w = new World('iso');
    w.history.run('Box', (e) => box(e, 0, 0, 1000, 1000, 1000));
    let id = 0;
    w.history.run('Section Plane', (e) => {
      id = e.addSection([0, 500, 0], [0, -1, 0]).id;
    });
    const [a, b] = w.renderer.sectionOutline(id);
    const onBorder = a!.clone().lerp(b!, 0.5);
    w.use(new SelectTool());

    w.history.run('Hide', (e) => e.updateSection(id, { hidden: true }));
    w.hoverAt(onBorder);
    expect([...w.hover.sections]).toEqual([]);
    w.click(onBorder);
    expect([...w.selection.sections]).toEqual([]);

    w.history.run('Show', (e) => e.updateSection(id, { hidden: false }));
    w.click(onBorder);
    expect([...w.selection.sections]).toEqual([id]);
  });

  it('draws thick cut lines that follow the plane and the model', () => {
    const w = new World('iso');
    w.history.run('Box', (e) => box(e, 0, 0, 1000, 1000, 1000));
    expect(w.renderer.cutPositions).toHaveLength(0);
    let id = 0;
    w.history.run('Section Plane', (e) => {
      id = e.addSection([0, 0, 500], [0, 0, 1]).id;
    });
    const segments = () => {
      const p = w.renderer.cutPositions;
      const out: Segment[] = [];
      for (let i = 0; i < p.length; i += 6)
        out.push([new Vector3(p[i], p[i + 1], p[i + 2]), new Vector3(p[i + 3], p[i + 4], p[i + 5])]);
      return out;
    };
    expect(closedLoops(segments())).toHaveLength(1);
    expect(segments().every(([a]) => Math.abs(a.z - 500) < 1e-6)).toBe(true);
    let thick = false;
    w.renderer.object.traverse((o) => {
      if ((o as { isLineSegments2?: boolean }).isLineSegments2) thick = true;
    });
    expect(thick).toBe(true);

    w.history.run('Move', (e) => e.updateSection(id, { origin: [0, 0, 250] }));
    expect(segments().every(([a]) => Math.abs(a.z - 250) < 1e-6)).toBe(true);
    // A second box drawn later is cut too.
    w.history.run('Box', (e) => box(e, 3000, 0, 1000, 1000, 1000));
    expect(closedLoops(segments())).toHaveLength(2);
    w.renderer.setShowSectionCuts(false);
    expect(w.renderer.cutPositions).toHaveLength(0);
  });
});

describe('house model (acceptance)', () => {
  /**
   * A 6 m × 5 m house with 200 mm walls, 2.5 m high: the footprint ring is pushed up, and the
   * floor inside stays on the ground.
   */
  function house(w: World): void {
    w.history.run('House', (e) => {
      const rect = (x0: number, y0: number, x1: number, y1: number) => {
        addEdge(e, P(x0, y0), P(x1, y0));
        addEdge(e, P(x1, y0), P(x1, y1));
        addEdge(e, P(x1, y1), P(x0, y1));
        addEdge(e, P(x0, y1), P(x0, y0));
      };
      rect(0, 0, 6000, 5000);
      rect(200, 200, 5800, 4800);
      const ring = [...e.faces.values()].find((f) => f.inner.length === 1)!;
      pushPull(e, ring, ring.normal.z > 0 ? 2500 : -2500);
    });
  }

  it('a horizontal section at 1 m clips the walls and draws their cut outlines', () => {
    const w = new World('top', 4000);
    house(w);
    const wallTop = w.px(P(100, 2500, 2500));
    const floor = w.px(P(3000, 2500, 0));
    const pickZ = (at: { x: number; y: number }) =>
      w.picker.pick(at.x, at.y, 6, { vertices: false, edges: false, faces: true }).faceHit?.point.z;
    expect(pickZ(wallTop)).toBeCloseTo(2500, 3);

    w.history.run('Section Plane', (e) => void e.addSection([0, 0, 1000], [0, 0, 1], 'Plan'));

    // The walls are clipped: drawn with the plane, and their tops can no longer be picked.
    const drawn = w.renderer.object.children[0]!.children.filter((o) => o.userData.kind) as unknown as {
      material: { clippingPlanes: unknown[] | null };
    }[];
    expect(drawn.length).toBeGreaterThan(0);
    for (const o of drawn) expect(o.material.clippingPlanes).toHaveLength(1);
    expect(pickZ(wallTop)).toBeUndefined(); // the walls have no bottom face: nothing is left under the cut
    expect(pickZ(floor)).toBeCloseTo(0, 3);

    // The cut outlines: the outside and the inside of the walls, each one closed loop at 1 m.
    const p = w.renderer.cutPositions;
    const segments: Segment[] = [];
    for (let i = 0; i < p.length; i += 6)
      segments.push([new Vector3(p[i], p[i + 1], p[i + 2]), new Vector3(p[i + 3], p[i + 4], p[i + 5])]);
    expect(segments).toHaveLength(8);
    for (const [a, b] of segments) expect([a.z, b.z].map((z) => Math.round(z))).toEqual([1000, 1000]);
    const loops = closedLoops(segments)!;
    expect(loops).toHaveLength(2);
    const extents = loops.map((loop) => {
      const xs = loop.map((q) => q.x);
      const ys = loop.map((q) => q.y);
      return [Math.round(Math.max(...xs) - Math.min(...xs)), Math.round(Math.max(...ys) - Math.min(...ys))];
    });
    expect(extents.sort((a, b) => b[0]! - a[0]!)).toEqual([
      [6000, 5000],
      [5600, 4600],
    ]);
  });
});
