import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { describeCall } from '../src/agent/describe';
import { type EditReport, ModelApi } from '../src/agent/ModelApi';
import { AGENT_TOOLS, resultText, runTool } from '../src/agent/tools';
import { unsupportedKeywords } from '../src/agent/validate';
import type { Model } from '../src/core/Model';
import { LOOP_CUT_MESSAGES } from '../src/core/ops/loopCut';
import { containerBounds, curveEdges } from '../src/core/ops/query';
import { snapshotModel } from '../src/core/serialize';
import { MoveTool } from '../src/tools/MoveTool';
import { SavedTextures } from '../src/app/SavedTextures';
import { loadStarterSet } from '../src/app/starterSet';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';
import { PushPullTool } from '../src/tools/PushPullTool';
import { RotateTool } from '../src/tools/RotateTool';
import { buildOutline } from '../src/ui/panels/viewModels';
import { UnitSettings } from '../src/units/UnitSettings';
import { edgeAt } from './filletHelpers';
import { P, World, headlessHost } from './helpers';

function setup() {
  const host = headlessHost();
  const api = new ModelApi(host);
  /** Runs a tool and returns its value, failing the test on an error result. */
  const call = async <T = EditReport>(name: string, input: object = {}): Promise<T> => {
    const result = await runTool(api, name, input);
    if (!result.ok) throw new Error(`${name}: ${result.error}`);
    return result.value as T;
  };
  /** Runs a tool that should fail and returns its message. */
  const fail = async (name: string, input: object = {}): Promise<string> => {
    const result = await runTool(api, name, input);
    if (result.ok) throw new Error(`${name} should have failed`);
    return result.error;
  };
  return { host, api, model: host.model, history: host.history, call, fail };
}

type Setup = ReturnType<typeof setup>;

/** The model as JSON with entity lists sorted by id (undo does not always keep their order). */
function state(model: Model): string {
  const sortById = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      const items = value.map(sortById);
      const id = (item: unknown) => (item as { id?: unknown } | null)?.id;
      return items.every((item) => typeof id(item) === 'number')
        ? items.sort((a, b) => (id(a) as number) - (id(b) as number))
        : items;
    }
    if (value && typeof value === 'object')
      return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, sortById(v)]));
    return value;
  };
  return JSON.stringify(sortById(snapshotModel(model)));
}

/** A box on the ground from a rectangle and a push: returns the reports of both steps. */
async function box({ call }: Setup, [x, y, z]: [number, number, number], [w, d, h]: [number, number, number]) {
  const rect = await call('draw_rectangle', { corner: [x, y, z], side_a: [w, 0, 0], side_b: [0, d, 0] });
  const face = rect.created.faces[0]!;
  const push = await call('push_pull', { face: face.id, distance: face.normal[2] > 0 ? h : -h });
  return { rect, push, face: face.id };
}

/** The same model, numbers compared to a millionth of a mm (two paths may round differently). */
function expectSameGeometry(a: Model, b: Model): void {
  const differ = (x: unknown, y: unknown, path: string): string | null => {
    if (typeof x === 'number' && typeof y === 'number') return Math.abs(x - y) < 1e-6 ? null : path;
    if (Array.isArray(x) && Array.isArray(y)) {
      if (x.length !== y.length) return `${path}.length`;
      for (let i = 0; i < x.length; i++) {
        const d = differ(x[i], y[i], `${path}[${i}]`);
        if (d) return d;
      }
      return null;
    }
    if (x && y && typeof x === 'object' && typeof y === 'object') {
      const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
      for (const k of keys) {
        const d = differ((x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k], `${path}.${k}`);
        if (d) return d;
      }
      return null;
    }
    return x === y ? null : path;
  };
  expect(differ(JSON.parse(state(a)), JSON.parse(state(b)), 'model')).toBeNull();
}

const near = (a: readonly number[], b: readonly number[]) =>
  a.every((value, i) => Math.abs(value - b[i]!) < 1e-6) && a.length === b.length;

// ------------------------------------------------------------------------------------------------

describe('model API and reports', () => {
  it('Box faces reported: the push reports a top face facing up at 750 mm', async () => {
    const s = setup();
    const { rect, push } = await box(s, [0, 0, 0], [1000, 500, 750]);
    expect(rect.changed).toBe(true);
    expect(rect.created.faces).toHaveLength(1);
    expect(rect.created.edges).toHaveLength(4);
    const top = push.created.faces.find((f) => near(f.normal, [0, 0, 1]));
    expect(top).toBeDefined();
    expect(top!.center[2]).toBeCloseTo(750);
    expect(top!.area).toBeCloseTo(500_000);
    expect(s.model.root.faces.size).toBe(6);
    for (const f of push.created.faces) expect(s.model.root.faces.has(f.id)).toBe(true);
  });

  it('Unknown face: an error naming the id, and the model and history unchanged', async () => {
    const s = setup();
    await box(s, [0, 0, 0], [1000, 1000, 1000]);
    const before = state(s.model);
    const position = s.history.position;
    expect(await s.fail('push_pull', { face: 999, distance: 100 })).toBe('There is no face 999 in the top level');
    expect(state(s.model)).toBe(before);
    expect(s.history.position).toBe(position);
  });

  it('Nothing changed: a move by [0, 0, 0] says so and adds no step', async () => {
    const s = setup();
    const { face } = await box(s, [0, 0, 0], [1000, 1000, 1000]);
    const group = (await s.call('make_group', { connected_to_face: face })).created.groups[0]!;
    const position = s.history.position;
    const report = await s.call('move', { groups: [group], vector: [0, 0, 0] });
    expect(report.changed).toBe(false);
    expect(report.note).toBe('Nothing changed');
    expect(s.history.position).toBe(position);
  });

  it('Editing inside a group: the rectangle goes into the group and the top level is unchanged', async () => {
    const s = setup();
    const { face } = await box(s, [0, 0, 0], [1000, 1000, 1000]);
    const group = (await s.call('make_group', { connected_to_face: face, name: 'Box' })).created.groups[0]!;
    const summary = await s.call<{ edit_context: { path: number[]; name: string } }>('enter_context', { id: group });
    expect(summary.edit_context).toEqual({ path: [group], name: `"Box" (${group})` });
    const topLevel = { faces: s.model.root.faces.size, edges: s.model.root.edges.size };
    await s.call('draw_rectangle', { corner: [3000, 0, 0], side_a: [500, 0, 0], side_b: [0, 500, 0] });
    const contents = s.model.root.groups.get(group)!.entities;
    expect(contents.faces.size).toBe(7);
    expect({ faces: s.model.root.faces.size, edges: s.model.root.edges.size }).toEqual(topLevel);
    // An id from the top level is not one of the group's.
    expect(await s.fail('erase', { groups: [group] })).toBe(`There is no group ${group} in "Box" (${group})`);
    await s.call('leave_context');
    expect(s.model.activeContext).toEqual([]);
    expect(await s.fail('leave_context')).toBe('Already editing the top level');
  });
});

// ------------------------------------------------------------------------------------------------

describe('reading and drawing tools', () => {
  it('Summary of an empty model', async () => {
    const s = setup();
    expect(await s.call('get_model_summary')).toEqual({
      counts: { faces: 0, edges: 0, groups: 0, instances: 0, materials: s.model.registry.materials.size },
      bounds: null,
      edit_context: { path: [], name: 'the top level' },
      display_unit: 'm',
      selected: 0,
    });
  });

  it('Display unit does not matter, and Rectangle becomes a face: 1000 × 500 is 1 m × 0.5 m', async () => {
    const s = setup();
    expect(s.host.units.unit).toBe('m');
    const report = await s.call('draw_rectangle', { corner: [0, 0, 0], side_a: [1000, 0, 0], side_b: [0, 500, 0] });
    expect(report.created.faces).toHaveLength(1);
    expect(report.created.faces[0]!.area).toBe(500_000); // 0.5 m²
    expect(report.created.edges).toHaveLength(4);
    const summary = await s.call<{ bounds: unknown }>('get_model_summary');
    expect(summary.bounds).toEqual({ min: [0, 0, 0], max: [1000, 500, 0] });
  });

  it('a rectangle whose sides are not perpendicular is an error', async () => {
    const s = setup();
    expect(await s.fail('draw_rectangle', { corner: [0, 0, 0], side_a: [1000, 0, 0], side_b: [100, 500, 0] })).toMatch(
      /not perpendicular/,
    );
    expect(s.model.root.edges.size).toBe(0);
  });

  it('Circle default segments: 24 edges from Preferences, one curve', async () => {
    const s = setup();
    expect(s.host.preferences.circleSegments).toBe(24);
    const report = await s.call('draw_circle', { center: [0, 0, 0], normal: [0, 0, 1], radius: 500 });
    expect(report.created.edges).toHaveLength(24);
    expect(report.created.faces).toHaveLength(1);
    const curve = s.model.root.edges.get(report.created.edges[0]!)!.curveId!;
    expect(curve).toBeDefined();
    expect(curveEdges(s.model.root, curve)).toHaveLength(24);
    const radii = [...s.model.root.vertices.values()].map((v) => v.position.length());
    for (const r of radii) expect(r).toBeCloseTo(500);
    const explicit = await s.call('draw_circle', {
      center: [2000, 0, 0],
      normal: [0, 0, 1],
      radius: 100,
      segments: 8,
    });
    expect(explicit.created.edges).toHaveLength(8);
  });

  it('polygons, arcs and closed lines', async () => {
    const s = setup();
    const hexagon = await s.call('draw_polygon', { center: [0, 0, 0], normal: [0, 0, 1], radius: 300 });
    expect(hexagon.created.edges).toHaveLength(6);
    expect(hexagon.created.faces).toHaveLength(1);

    const arc = await s.call('draw_arc', {
      center: [2000, 0, 0],
      start: [2500, 0, 0],
      angle_degrees: 90,
      normal: [0, 0, 1],
    });
    expect(arc.created.edges).toHaveLength(12); // arcSegments
    const end = [...s.model.root.vertices.values()].find((v) => v.position.distanceTo(P(2000, 500)) < 1e-6);
    expect(end).toBeDefined();
    expect(
      await s.fail('draw_arc', { center: [0, 0, 0], start: [0, 0, 500], angle_degrees: 90, normal: [0, 0, 1] }),
    ).toMatch(/plane through the centre/);

    const triangle = await s.call('draw_lines', {
      points: [
        [5000, 0, 0],
        [6000, 0, 0],
        [5000, 1000, 0],
      ],
      closed: true,
    });
    expect(triangle.created.faces).toHaveLength(1);
    expect(triangle.created.faces[0]!.area).toBeCloseTo(500_000);
  });

  it('lists faces, groups and materials, and finds faces by direction and place', async () => {
    const s = setup();
    const { face } = await box(s, [0, 0, 0], [1000, 1000, 1000]);
    const faces = await s.call<{ total: number; items: { id: number }[] }>('list_entities', { kind: 'faces' });
    expect(faces.total).toBe(6);
    const page = await s.call<{ items: unknown[] }>('list_entities', { kind: 'faces', offset: 4, limit: 10 });
    expect(page.items).toHaveLength(2);

    const up = await s.call<{ id: number; center: number[] }[]>('find_faces', { normal: [0, 0, 1] });
    expect(up).toHaveLength(1);
    expect(up[0]!.center).toEqual([500, 500, 1000]);
    const nearest = await s.call<{ id: number; normal: number[] }[]>('find_faces', { near: [500, -100, 500], max: 1 });
    expect(nearest[0]!.normal).toEqual([0, -1, 0]);

    await s.call('make_group', { connected_to_face: face, name: 'Cube' });
    const groups = await s.call<{ items: { name: string; bounds: unknown }[] }>('list_entities', { kind: 'groups' });
    expect(groups.items).toEqual([
      expect.objectContaining({ name: 'Cube', bounds: { min: [0, 0, 0], max: [1000, 1000, 1000] } }),
    ]);
  });

  it('reading tools leave the undo history and the selection unchanged', async () => {
    const s = setup();
    const { face } = await box(s, [0, 0, 0], [1000, 1000, 1000]);
    s.host.selection.set([], [face]);
    const position = s.history.position;
    const before = state(s.model);
    await s.call('get_model_summary');
    await s.call('list_textures');
    for (const kind of ['faces', 'edges', 'groups', 'instances', 'materials']) await s.call('list_entities', { kind });
    expect(await s.call('get_selection')).toEqual({
      faces: [face],
      edges: [],
      groups: [],
      instances: [],
      sections: [],
    });
    await s.call('find_faces', { normal: [0, 0, 1], near: [0, 0, 0] });
    expect(s.history.position).toBe(position);
    expect([...s.host.selection.faces]).toEqual([face]);
    expect(state(s.model)).toBe(before);
  });
});

// ------------------------------------------------------------------------------------------------

describe('modifying tools', () => {
  it('Push past the far face: the opening and a block in a new group, not an error', async () => {
    const s = setup();
    await box(s, [0, 0, 0], [1000, 1000, 18]);
    const square = await s.call('draw_rectangle', { corner: [300, 300, 18], side_a: [400, 0, 0], side_b: [0, 400, 0] });
    const report = await s.call('push_pull', { face: square.created.faces[0]!.id, distance: -30 });
    expect(report.changed).toBe(true);
    expect(report.created.groups).toHaveLength(1);
    const group = s.model.root.groups.get(report.created.groups[0]!)!;
    expect(containerBounds(group.entities)).toMatchObject({ min: { z: -12 }, max: { z: 0 } });
  });

  it('Array of copies: three copies of a group, 600 mm apart', async () => {
    const s = setup();
    const { face } = await box(s, [0, 0, 0], [500, 500, 500]);
    const group = (await s.call('make_group', { connected_to_face: face })).created.groups[0]!;
    const report = await s.call('move', { groups: [group], vector: [600, 0, 0], copy: true, copies: 3 });
    expect(report.created.groups).toHaveLength(3);
    const xs = [...s.model.root.groups.values()]
      .map((g) => new Vector3().setFromMatrixPosition(g.transform).x)
      .sort((a, b) => a - b);
    expect(xs).toEqual([0, 600, 1200, 1800]);
    // divide: two copies between the original and 600
    const divided = await s.call('move', { groups: [group], vector: [0, 600, 0], copy: true, copies: 2, divide: true });
    const ys = divided.created.groups
      .map((id) => new Vector3().setFromMatrixPosition(s.model.root.groups.get(id)!.transform).y)
      .sort((a, b) => a - b);
    expect(ys).toEqual([300, 600]);
  });

  it("Rotate about an axis: a quarter turn about Z turns the group's bounds", async () => {
    const s = setup();
    const { face } = await box(s, [0, 0, 0], [1000, 500, 100]);
    const group = (await s.call('make_group', { connected_to_face: face })).created.groups[0]!;
    await s.call('rotate', { groups: [group], origin: [0, 0, 0], axis: [0, 0, 1], angle_degrees: 90 });
    const g = s.model.root.groups.get(group)!;
    const bounds = containerBounds(g.entities)!.applyMatrix4(g.transform);
    expect(bounds.min.x).toBeCloseTo(-500);
    expect(bounds.max.x).toBeCloseTo(0);
    expect(bounds.min.y).toBeCloseTo(0);
    expect(bounds.max.y).toBeCloseTo(1000);
  });

  it('scale, erase with connected_to_face, offset and sweep', async () => {
    const s = setup();
    const { face } = await box(s, [0, 0, 0], [1000, 1000, 1000]);
    const group = (await s.call('make_group', { connected_to_face: face })).created.groups[0]!;
    await s.call('scale', { groups: [group], origin: [0, 0, 0], factors: [1, 1, 2] });
    const g = s.model.root.groups.get(group)!;
    expect(containerBounds(g.entities)!.applyMatrix4(g.transform).max.z).toBeCloseTo(2000);
    expect(await s.fail('scale', { groups: [group], origin: [0, 0, 0], factors: [1, 0, 1] })).toMatch(/flatten/);

    const loose = await box(s, [3000, 0, 0], [500, 500, 500]);
    const erased = await s.call('erase', { connected_to_face: loose.face });
    expect(erased.removed.faces).toHaveLength(6);
    expect(s.model.root.faces.size).toBe(0);

    const square = (
      await s.call('draw_rectangle', { corner: [0, 3000, 0], side_a: [1000, 0, 0], side_b: [0, 1000, 0] })
    ).created.faces[0]!.id;
    const inner = await s.call('offset', { face: square, distance: -100 });
    expect(s.model.root.faces.size).toBe(2);
    expect(inner.created.faces.map((f) => f.area)).toEqual([640_000]); // the outer face stays, as a ring
    expect(s.model.root.faces.get(square)).toBeDefined();

    // Sweep: a 100 mm square profile standing at the start of a 2 m path along X.
    const y = 6000;
    const path = await s.call('draw_lines', {
      points: [
        [0, y, 0],
        [2000, y, 0],
      ],
    });
    const profile = await s.call('draw_rectangle', { corner: [0, y, 0], side_a: [0, 100, 0], side_b: [0, 0, 100] });
    const swept = await s.call('sweep', { profile: profile.created.faces[0]!.id, path: path.created.edges });
    expect(swept.changed).toBe(true);
    expect(swept.created.faces.length).toBeGreaterThanOrEqual(5);
    expect(s.history.undoLabel).toBe('Sweep');
    expect(await s.fail('sweep', { profile: 12345, path: path.created.edges })).toMatch(/no face 12345/);
  });

  it('a target with nothing in it is an error', async () => {
    const s = setup();
    expect(await s.fail('move', { vector: [1, 0, 0] })).toMatch(/Nothing to act on/);
    expect(await s.fail('erase', {})).toMatch(/Nothing to act on/);
  });

  describe('gives the same geometry as the interactive tool', () => {
    const square = () => {
      const w = new World('top');
      w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
      return w;
    };
    const agentOn = (w: World) => new ModelApi(headlessHost(w.model, w.history));

    it('push/pull', async () => {
      const byTool = new World('iso');
      byTool.units.setUnit('m');
      byTool.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
      const tool = new PushPullTool();
      byTool.use(tool);
      byTool.click(P(500, 500, 0));
      expect(tool.onVcbInput('0.75')).toBe(true);

      const byAgent = square();
      const result = await runTool(agentOn(byAgent), 'push_pull', { face: byAgent.faces[0]!.id, distance: 750 });
      expect(result.ok).toBe(true);
      expectSameGeometry(byAgent.model, byTool.model);
    });

    it('move', async () => {
      const byTool = square();
      byTool.selection.set([], [byTool.faces[0]!.id]);
      const tool = new MoveTool();
      byTool.use(tool);
      byTool.click(P(500, 500));
      expect(tool.onVcbInput('0,0,500mm')).toBe(true);

      const byAgent = square();
      await runTool(agentOn(byAgent), 'move', { faces: [byAgent.faces[0]!.id], vector: [0, 0, 500] });
      expectSameGeometry(byAgent.model, byTool.model);
    });

    it('rotate', async () => {
      const byTool = square();
      byTool.selection.set([], [byTool.faces[0]!.id]);
      const tool = new RotateTool();
      byTool.use(tool);
      byTool.click(P(500, 500));
      byTool.click(P(1500, 500));
      expect(tool.onVcbInput('90')).toBe(true);

      const byAgent = square();
      const face = byAgent.faces[0]!;
      await runTool(agentOn(byAgent), 'rotate', {
        faces: [face.id],
        origin: [500, 500, 0],
        axis: face.normal.toArray(),
        angle_degrees: 90,
      });
      expectSameGeometry(byAgent.model, byTool.model);
    });
  });
});

// ------------------------------------------------------------------------------------------------

describe('organising, material and context tools', () => {
  it('Group the legs: a group named "Leg" holding the leg', async () => {
    const s = setup();
    const { face } = await box(s, [0, 0, 0], [50, 50, 710]);
    const report = await s.call('make_group', { connected_to_face: face, name: 'Leg' });
    expect(report.created.groups).toHaveLength(1);
    expect(report.removed.faces).toHaveLength(6);
    const outline = buildOutline(s.model);
    expect(outline.children.map((n) => n.name)).toEqual(['Leg']);
    expect(s.model.root.groups.get(report.created.groups[0]!)!.entities.faces.size).toBe(6);
  });

  it('Paint the top: a material "Oak" painted on a group', async () => {
    const s = setup();
    const { face } = await box(s, [0, 0, 710], [1800, 900, 40]);
    const group = (await s.call('make_group', { connected_to_face: face, name: 'Top' })).created.groups[0]!;
    const created = await s.call<EditReport & { material: string }>('create_material', {
      name: 'Oak',
      color: '#B5835A',
    });
    expect(created.material).toMatch(/^m\d+$/);
    expect(s.model.registry.materials.get(created.material)).toMatchObject({
      name: 'Oak',
      color: '#b5835a',
      opacity: 1,
    });
    const again = await s.call<{ material: string; changed: boolean }>('create_material', {
      name: 'Oak',
      color: '#000000',
    });
    expect(again).toMatchObject({ material: created.material, changed: false });

    await s.call('paint', { material: created.material, groups: [group] });
    expect(s.model.root.groups.get(group)!.material).toBe(created.material);
    const materials = await s.call<{ items: { name: string }[] }>('list_entities', { kind: 'materials' });
    expect(materials.items.map((m) => m.name)).toContain('Oak');

    expect(await s.fail('paint', { material: 'm999', groups: [group] })).toBe('There is no material m999');
    expect(await s.fail('create_material', { name: 'Bad', color: 'brown' })).toMatch(/#rrggbb/);
  });

  it('paints faces on the front, the back or both sides', async () => {
    const s = setup();
    const face = (await s.call('draw_rectangle', { corner: [0, 0, 0], side_a: [100, 0, 0], side_b: [0, 100, 0] }))
      .created.faces[0]!.id;
    const red = (await s.call<{ material: string }>('create_material', { name: 'Red', color: '#ff0000' })).material;
    await s.call('paint', { material: red, faces: [face], side: 'back' });
    const f = s.model.root.faces.get(face)!;
    expect([f.frontMaterial, f.backMaterial]).toEqual([undefined, red]);
    await s.call('paint', { material: red, faces: [face], side: 'both' });
    expect([f.frontMaterial, f.backMaterial]).toEqual([red, red]);
  });

  it('repaint_contents paints a group over the paint inside it, as one undo step; without it that paint stays', async () => {
    const s = setup();
    const { face } = await box(s, [0, 0, 0], [500, 500, 500]);
    const group = (await s.call('make_group', { connected_to_face: face, name: 'Block' })).created.groups[0]!;
    const red = (await s.call<{ material: string }>('create_material', { name: 'Red', color: '#ff0000' })).material;
    const marble = (await s.call<{ material: string }>('create_material', { name: 'Marble', color: '#eeeeee' }))
      .material;
    const inside = () => [...s.model.root.groups.get(group)!.entities.faces.values()];
    const [top] = inside();
    await s.call('enter_context', { id: group });
    await s.call('paint', { material: red, faces: [top!.id], side: 'both' });
    await s.call('leave_context', {});

    await s.call('paint', { material: marble, groups: [group] });
    expect(s.model.root.groups.get(group)!.material).toBe(marble);
    expect(inside().filter((f) => f.frontMaterial === red)).toHaveLength(1); // kept by default

    const undoLabelBefore = s.history.undoLabel;
    await s.call('paint', { material: marble, groups: [group], repaint_contents: true });
    expect(inside().every((f) => f.frontMaterial === undefined && f.backMaterial === undefined)).toBe(true);
    expect(s.history.undoLabel).toBe('Paint');
    s.history.undo();
    expect(inside().filter((f) => f.frontMaterial === red)).toHaveLength(1);
    expect(s.history.undoLabel).toBe(undoLabelBefore);
  });

  it('repaint_contents has no effect on faces and component instances', async () => {
    const s = setup();
    const { face } = await box(s, [0, 0, 0], [500, 500, 500]);
    const instance = (await s.call('make_component', { connected_to_face: face, name: 'Block' })).created.instances[0]!;
    const red = (await s.call<{ material: string }>('create_material', { name: 'Red', color: '#ff0000' })).material;
    const definition = s.model.root.instances.get(instance)!.definition;
    const part = [...s.model.registry.definitions.get(definition)!.entities.faces.values()][0]!;
    part.frontMaterial = red;
    await s.call('paint', { material: red, instances: [instance], repaint_contents: true });
    expect(s.model.root.instances.get(instance)!.material).toBe(red);
    expect(part.frontMaterial).toBe(red);
  });

  it('components, explode and rename', async () => {
    const s = setup();
    const { face } = await box(s, [0, 0, 0], [500, 500, 500]);
    const instance = (await s.call('make_component', { connected_to_face: face, name: 'Block' })).created.instances[0]!;
    expect(s.model.root.instances.get(instance)!.name).toBe('Block');
    await s.call('rename', { kind: 'instance', id: instance, name: 'Big block' });
    expect(s.model.root.instances.get(instance)!.name).toBe('Big block');
    expect(await s.fail('rename', { kind: 'group', id: instance, name: 'x' })).toBe(
      `There is no group ${instance} in the top level`,
    );
    const exploded = await s.call('explode', { instances: [instance] });
    expect(exploded.removed.instances).toEqual([instance]);
    expect(s.model.root.faces.size).toBe(6);
  });
});

// ------------------------------------------------------------------------------------------------

describe('fillet', () => {
  /** The ids of the edges of the box's top face, found by height. */
  const topEdges = (s: Setup, z: number) =>
    [...s.model.root.edges.values()].filter((e) => e.start.position.z === z && e.end.position.z === z).map((e) => e.id);

  it('Round four top edges: one undo step, with mitred corners', async () => {
    const s = setup();
    await box(s, [0, 0, 0], [1000, 600, 100]);
    const before = state(s.model);
    const report = await s.call('fillet', { edges: topEdges(s, 100), radius: 20 });
    expect(report.changed).toBe(true);
    expect(report.created.faces.length).toBeGreaterThan(4 * 8);
    expect(report.note).toBeUndefined();
    expect(s.history.undoLabel).toMatch(/Fillet/);
    s.history.undo();
    expect(state(s.model)).toBe(before);
  });

  it('Chamfer a corner of a rectangle: one flat cut, no curve', async () => {
    const s = setup();
    const rect = await s.call('draw_rectangle', { corner: [0, 0, 0], side_a: [1000, 0, 0], side_b: [0, 600, 0] });
    const report = await s.call('fillet', {
      face: rect.created.faces[0]!.id,
      corner: [1000, 600, 0],
      radius: 100,
      segments: 1,
    });
    expect(report.changed).toBe(true);
    const face = [...s.model.root.faces.values()][0]!;
    expect(face.loops().flat()).toHaveLength(5);
  });

  it('Round a corner of a rectangle: the arc is added as a curve', async () => {
    const s = setup();
    const rect = await s.call('draw_rectangle', { corner: [0, 0, 0], side_a: [1000, 0, 0], side_b: [0, 600, 0] });
    await s.call('fillet', { face: rect.created.faces[0]!.id, corner: [0, 0, 0], radius: 100 });
    const face = [...s.model.root.faces.values()][0]!;
    expect(face.loops().flat().length).toBeGreaterThan(8);
  });

  it('A radius the faces cannot take is reduced, and the reply says so', async () => {
    const s = setup();
    await box(s, [0, 0, 0], [50, 50, 50]);
    const report = await s.call('fillet', { edges: topEdges(s, 50).slice(0, 1), radius: 200 });
    expect(report.changed).toBe(true);
    expect(report.note).toMatch(/radius was reduced to .* mm/);
  });

  it('Edges together with a face, a missing form or a missing id fail with a reason', async () => {
    const s = setup();
    const { face } = await box(s, [0, 0, 0], [500, 500, 100]);
    const edges = topEdges(s, 100);
    expect(await s.fail('fillet', { edges, face, corner: [0, 0, 100], radius: 10 })).toMatch(/not both/);
    expect(await s.fail('fillet', { radius: 10 })).toMatch(/Give the edges/);
    expect(await s.fail('fillet', { face, radius: 10 })).toMatch(/both the face and a point/);
    expect(await s.fail('fillet', { edges: [9999], radius: 10 })).toMatch(/no edge 9999/);
    expect(await s.fail('fillet', { edges, radius: 0 })).toMatch(/above zero/);
    expect(await s.fail('fillet', { face, corner: [250, 250, 100], radius: 10 })).toMatch(/within 1 mm/);
  });

  it('A refusal changes nothing and is not an undo step', async () => {
    const s = setup();
    await box(s, [0, 0, 0], [500, 500, 100]);
    const top = topEdges(s, 100);
    const before = state(s.model);
    const label = s.history.undoLabel;
    // Three edges meeting at one corner cannot be rounded together.
    const corner = [...s.model.root.edges.values()].filter((e) =>
      [e.start, e.end].some((v) => v.position.x === 0 && v.position.y === 0 && v.position.z === 100),
    );
    expect(await s.fail('fillet', { edges: corner.map((e) => e.id), radius: 10 })).toMatch(/\S/);
    expect(top.length).toBe(4);
    expect(state(s.model)).toBe(before);
    expect(s.history.undoLabel).toBe(label);
  });

  it('Its summary names the edges and the radius, and a chamfer is called one', () => {
    expect(describeCall('fillet', { edges: [1, 2], radius: 20 }, (mm) => `${mm}mm`)).toBe('Round 2 edges by 20mm');
    expect(describeCall('fillet', { face: 4, corner: [0, 0, 0], radius: 20, segments: 1 }, (mm) => `${mm}mm`)).toBe(
      'Chamfer a corner of face 4 by 20mm',
    );
  });
});

describe('loop_cut', () => {
  type Report = EditReport & { cuts: { point: number[]; closed: boolean }[] };
  type Point = [number, number, number];

  /** The id of the edge between two points. */
  const edgeId = (s: Setup, a: Point, b: Point) => edgeAt(s.model.root, P(...a), P(...b)).id;
  /** The heights of the corners between the ground and the top of a 1000 mm box, each once. */
  const heights = (s: Setup) =>
    [...new Set([...s.model.root.vertices.values()].map((v) => Math.round(v.position.z)))]
      .filter((z) => z > 0 && z < 1000)
      .sort((a, b) => a - b);
  const upright = (s: Setup) => edgeId(s, [0, 0, 0], [0, 0, 1000]);
  const cube = async () => {
    const s = setup();
    await box(s, [0, 0, 0], [1000, 1000, 1000]);
    return s;
  };

  it('Cut at a height: split all round, the loop closed, and one undo restores the box', async () => {
    const s = await cube();
    const before = state(s.model);
    const report = await s.call<Report>('loop_cut', { edge: upright(s), point: [0, 0, 300] });
    expect(report.changed).toBe(true);
    expect(report.cuts).toEqual([{ point: [0, 0, 300], closed: true }]);
    expect(report.note).toBeUndefined();
    expect(report.created.faces.length).toBeGreaterThan(0);
    expect(s.model.root.faces.size).toBe(10);
    expect(heights(s)).toEqual([300]);
    expect(s.history.undoLabel).toBe('Loop Cut');
    s.history.undo();
    expect(state(s.model)).toBe(before);
  });

  it('With no point and no number, one cut in the middle; a point within 1 mm counts as on the edge', async () => {
    const s = await cube();
    expect((await s.call<Report>('loop_cut', { edge: upright(s) })).cuts[0]!.point).toEqual([0, 0, 500]);
    s.history.undo();
    const near = await s.call<Report>('loop_cut', { edge: upright(s), point: [0.6, 0, 200] });
    expect(near.cuts[0]!.point).toEqual([0, 0, 200]);
  });

  it('Even cuts on a rounded box: three closed loops across the strips, and the new faces listed', async () => {
    const s = await cube();
    await s.call('fillet', { edges: [edgeId(s, [0, 0, 1000], [1000, 0, 1000])], radius: 100 });
    const faces = s.model.root.faces.size;
    // The far top edge, parallel to the rounded one, is cut across: the loops cross the strips.
    const report = await s.call<Report>('loop_cut', {
      edge: edgeId(s, [0, 1000, 1000], [1000, 1000, 1000]),
      cuts: 3,
    });
    expect(report.cuts.map((c) => c.closed)).toEqual([true, true, true]);
    expect(report.cuts.map((c) => c.point[0]).sort((a, b) => a! - b!)).toEqual([250, 500, 750]);
    // The two side faces are not crossed; the top, the bottom, the other side and each of the 8 strips are.
    expect(s.model.root.faces.size).toBe(faces + 3 * 12);
    expect(report.created.faces.length).toBeGreaterThanOrEqual(3 * 12);
    for (const f of report.created.faces) expect(s.model.root.faces.has(f.id)).toBe(true);
  });

  it('A cut that stops: the reply says it did not close into a loop', async () => {
    const s = setup();
    const corners: Point[] = [
      [0, 0, 0],
      [1000, 0, 0],
      [1000, 500, 0],
      [500, 500, 0],
      [500, 1000, 0],
      [0, 1000, 0],
    ];
    const drawn = await s.call('draw_lines', { points: corners, closed: true });
    const face = drawn.created.faces[0]!;
    await s.call('push_pull', { face: face.id, distance: face.normal[2] > 0 ? 1000 : -1000 });
    // Up a side and on to the top, which has six sides.
    const report = await s.call<Report>('loop_cut', { edge: edgeId(s, [0, 0, 0], [1000, 0, 0]) });
    expect(report.changed).toBe(true);
    expect(report.cuts.map((c) => c.closed)).toEqual([false]);
  });

  it('Point moved: clear of a rounded corner, and the reply gives the position', async () => {
    const s = await cube();
    await s.call('fillet', { edges: [edgeId(s, [0, 0, 1000], [1000, 0, 1000])], radius: 100 });
    const bottom = edgeId(s, [0, 0, 0], [0, 1000, 0]);
    const report = await s.call<Report>('loop_cut', { edge: bottom, point: [0, 50, 0] });
    expect(report.cuts).toEqual([{ point: [0, 101, 0], closed: true }]);
    expect(report.note).toContain('[0, 101, 0]');
  });

  it('Both forms, an edge that is not there, a point off the edge and refusals change nothing', async () => {
    const s = await cube();
    const edge = upright(s);
    const before = state(s.model);
    const label = s.history.undoLabel;
    expect(await s.fail('loop_cut', { edge, point: [0, 0, 300], cuts: 2 })).toMatch(/either a point or a number/);
    expect(await s.fail('loop_cut', { edge: 9999 })).toBe('There is no edge 9999 in the top level');
    expect(await s.fail('loop_cut', { edge, point: [2, 0, 300] })).toBe(`The point is not within 1 mm of edge ${edge}`);
    expect(await s.fail('loop_cut', { edge, point: [0, 0, 1002] })).toMatch(/within 1 mm/);
    // What the tool refuses, with its reason.
    expect(await s.fail('loop_cut', { edge, point: [0, 0, 0] })).toBe(LOOP_CUT_MESSAGES.zero);
    expect(await s.fail('loop_cut', { edge, point: [0, 0, 1000] })).toBe(LOOP_CUT_MESSAGES.long);
    expect(await s.fail('loop_cut', { edge, cuts: 0 })).toMatch(/at least 1/);
    expect(await s.fail('loop_cut', { edge, cuts: 100 })).toMatch(/at most 99/);
    expect(state(s.model)).toBe(before);
    expect(s.history.undoLabel).toBe(label);

    // An arc at the end of a rounded edge is no place to start from.
    await s.call('fillet', { edges: [edgeId(s, [0, 0, 1000], [1000, 0, 1000])], radius: 100 });
    const arc = [...s.model.root.edges.values()].find(
      (e) => e.visible && [e.start, e.end].every((v) => v.position.x === 0 && v.position.z > 900) && e.length() < 30,
    )!;
    const rounded = state(s.model);
    expect(await s.fail('loop_cut', { edge: arc.id })).toBe(LOOP_CUT_MESSAGES.corner);
    expect(state(s.model)).toBe(rounded);
  });

  it('is labelled in plain words in the assistant pane', () => {
    const f = (mm: number) => `${mm}`;
    expect(describeCall('loop_cut', { edge: 5, point: [0, 0, 300] }, f)).toBe('Loop cut from edge 5');
    expect(describeCall('loop_cut', { edge: 5, cuts: 3 }, f)).toBe('3 loop cuts from edge 5');
  });
});

describe('the tool list', () => {
  it('Listing the tools: every tool, in a fixed order, with a description', () => {
    expect(AGENT_TOOLS.map((t) => t.name)).toEqual([
      'get_model_summary',
      'list_entities',
      'list_textures',
      'get_selection',
      'find_faces',
      'draw_lines',
      'draw_rectangle',
      'draw_circle',
      'draw_polygon',
      'draw_arc',
      'push_pull',
      'offset',
      'sweep',
      'move',
      'rotate',
      'scale',
      'fillet',
      'loop_cut',
      'erase',
      'make_group',
      'make_component',
      'explode',
      'rename',
      'enter_context',
      'leave_context',
      'create_material',
      'paint',
      'set_view',
      'capture_view',
    ]);
    for (const tool of AGENT_TOOLS) expect(tool.description.length, tool.name).toBeGreaterThan(20);
  });

  it('Sweep is summarised as Sweep in the assistant pane', () => {
    expect(describeCall('sweep', { profile: 3, path: [4, 5] }, (mm) => `${mm}mm`)).toBe('Sweep: face 3 along 2 edges');
  });

  it('The old name is gone: no tool is named follow_me', () => {
    expect(AGENT_TOOLS.some((t) => t.name === 'follow_me')).toBe(false);
  });

  it('every schema is an object with no extra properties and only supported keywords', () => {
    for (const tool of AGENT_TOOLS) {
      expect(tool.input_schema.type, tool.name).toBe('object');
      expect(tool.input_schema.additionalProperties, tool.name).toBe(false);
      expect(unsupportedKeywords(tool.input_schema), tool.name).toEqual([]);
      for (const key of tool.input_schema.required ?? [])
        expect(tool.input_schema.properties?.[key], `${tool.name}.${key}`).toBeDefined();
    }
  });

  it('Headless use: setting or capturing the view without a viewport is an error', async () => {
    const s = setup();
    const message = 'No view is available here, so the view cannot be set or captured';
    expect(await s.fail('capture_view')).toBe(message);
    expect(await s.fail('set_view', { view: 'iso' })).toBe(message);
  });

  it('returns a capture as an image beside the value', async () => {
    const host = headlessHost();
    const image = { mediaType: 'image/png' as const, base64: 'AAAA', width: 2, height: 1 };
    const views: string[] = [];
    const api = new ModelApi({
      ...host,
      view: { setView: (v) => views.push(v), zoomExtents: () => views.push('extents'), capture: async () => image },
    });
    expect(await runTool(api, 'capture_view', {})).toEqual({ ok: true, value: { captured: true }, image });
    expect(await runTool(api, 'set_view', { view: 'top', zoom_extents: true })).toMatchObject({ ok: true });
    expect(views).toEqual(['top', 'extents']);
  });

  it('builds a table only through the tools: a top and four legs, each grouped, the top painted', async () => {
    const s = setup();
    // One leg, grouped, then copied to the other three corners.
    const leg = await box(s, [0, 0, 0], [50, 50, 710]);
    const legGroup = (await s.call('make_group', { connected_to_face: leg.face, name: 'Leg' })).created.groups[0]!;
    const second = (await s.call('move', { groups: [legGroup], vector: [1750, 0, 0], copy: true })).created.groups[0]!;
    await s.call('move', { groups: [legGroup, second], vector: [0, 850, 0], copy: true });
    // The top sits on the legs; grouped legs do not stick to it.
    const top = await box(s, [0, 0, 710], [1800, 900, 40]);
    const topGroup = (await s.call('make_group', { connected_to_face: top.face, name: 'Top' })).created.groups[0]!;
    const oak = (await s.call<{ material: string }>('create_material', { name: 'Oak', color: '#b5835a' })).material;
    await s.call('paint', { material: oak, groups: [topGroup] });

    const summary = await s.call<{ counts: { faces: number; groups: number }; bounds: unknown }>('get_model_summary');
    expect(summary.counts).toMatchObject({ faces: 0, groups: 5 });
    expect(summary.bounds).toEqual({ min: [0, 0, 0], max: [1800, 900, 750] });
    const outline = buildOutline(s.model);
    expect(outline.children.map((n) => n.name).sort()).toEqual(['Leg', 'Leg', 'Leg', 'Leg', 'Top']);
    for (const g of s.model.root.groups.values()) expect(g.entities.faces.size, g.name).toBe(6);
    expect(s.model.root.groups.get(topGroup)!.material).toBe(oak);
    const legCorners = [...s.model.root.groups.values()]
      .filter((g) => g.name === 'Leg')
      .map((g) => {
        const b = containerBounds(g.entities)!.applyMatrix4(g.transform);
        return [b.min.x, b.min.y];
      })
      .sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
    expect(legCorners).toEqual([
      [0, 0],
      [0, 850],
      [1750, 0],
      [1750, 850],
    ]);
  });
});

describe('tool-call summaries for the pane', () => {
  const metres = new UnitSettings();
  const format = (mm: number) => metres.format(mm);

  it('gives lengths in the display unit', () => {
    expect(describeCall('push_pull', { face: 12, distance: 750 }, format)).toBe('Push/pull face 12 by 0.750m');
    const cm = new UnitSettings();
    cm.setUnit('cm');
    expect(describeCall('push_pull', { face: 12, distance: 750 }, (mm) => cm.format(mm))).toBe(
      'Push/pull face 12 by 75.0cm',
    );
    expect(
      describeCall('draw_rectangle', { corner: [0, 0, 0], side_a: [1800, 0, 0], side_b: [0, 900, 0] }, format),
    ).toBe('Draw a rectangle 1.800m × 0.900m');
    expect(describeCall('draw_circle', { center: [0, 0, 0], normal: [0, 0, 1], radius: 25 }, format)).toBe(
      'Draw a circle, radius 0.025m',
    );
  });

  it('names what a call acts on', () => {
    expect(describeCall('move', { groups: [4], vector: [600, 0, 0], copy: true, copies: 3 }, format)).toBe(
      'Copy group 4 by 0.600m (×3)',
    );
    expect(
      describeCall(
        'rotate',
        { faces: [1, 2], groups: [3], origin: [0, 0, 0], axis: [0, 0, 1], angle_degrees: 90 },
        format,
      ),
    ).toBe('Rotate 2 faces and group 3 by 90°');
    expect(describeCall('make_group', { connected_to_face: 9, name: 'Leg' }, format)).toBe(
      'Make group "Leg" of the solid of face 9',
    );
    expect(describeCall('set_view', { view: 'iso', zoom_extents: true }, format)).toBe('Set the iso view, zoom to fit');
    expect(describeCall('capture_view', {}, format)).toBe('Look at the view');
  });

  it('has a summary for every tool, and survives odd input', () => {
    for (const tool of AGENT_TOOLS) expect(describeCall(tool.name, {}, format), tool.name).not.toBe(tool.name);
    expect(describeCall('push_pull', 'nonsense', format)).toBe('Push/pull face ? by 0.000m');
    expect(describeCall('unknown_tool', {}, format)).toBe('unknown_tool');
  });
});

describe('result text', () => {
  it("is the value's JSON for a success and the message for a failure", () => {
    expect(resultText({ ok: true, value: { created: { faces: [{ id: 3 }] } } })).toBe(
      '{"created":{"faces":[{"id":3}]}}',
    );
    expect(resultText({ ok: false, error: 'There is no face 99 in Model' })).toBe('There is no face 99 in Model');
  });

  it('leaves an image out of the text', () => {
    const image = { mediaType: 'image/png' as const, base64: 'AAAA', width: 2, height: 1 };
    expect(resultText({ ok: true, value: { captured: true }, image })).toBe('{"captured":true}');
  });
});

// ------------------------------------------------------------------------------------------------

describe('textures for agents', () => {
  type Listed = {
    count: number;
    note?: string;
    textures: {
      id: string;
      name: string;
      group: string | null;
      width: number;
      height: number;
      turned: boolean;
      color: string;
      tint?: string;
      opacity?: number;
    }[];
  };
  type Item = {
    id: string;
    group?: string;
    texture?: string;
    texture_width?: number;
    texture_height?: number;
    texture_turned?: boolean;
  };
  const items = async (s: Setup) => (await s.call<{ items: Item[] }>('list_entities', { kind: 'materials' })).items;
  const PICTURE = 'data:image/jpeg;base64,/9j/AAAA';

  /** The person's list over memory storage, with the starter set as the app has it, and a world that reads it. */
  const withList = (starter = true) => {
    const platform = new MemoryPlatform();
    let next = 0;
    const list = new SavedTextures(platform.savedTextures, {
      newId: () => `t${++next}`,
      ...(starter && { starter: loadStarterSet }),
    });
    const textures = async () => {
      await list.load();
      return list.list();
    };
    const host = headlessHost(undefined, undefined, textures);
    const api = new ModelApi(host);
    const call = async <T = EditReport>(name: string, input: object = {}): Promise<T> => {
      const result = await runTool(api, name, input);
      if (!result.ok) throw new Error(`${name}: ${result.error}`);
      return result.value as T;
    };
    const fail = async (name: string, input: object = {}): Promise<string> => {
      const result = await runTool(api, name, input);
      if (result.ok) throw new Error(`${name} should have failed`);
      return result.error;
    };
    return { list, host, api, model: host.model, history: host.history, call, fail };
  };
  type World = ReturnType<typeof withList>;
  /** The id of the texture the list has under this name. */
  const idOf = async (s: World, name: string) => {
    const listed = await s.call<Listed>('list_textures');
    return listed.textures.find((t) => t.name === name)!.id;
  };
  const addPicture = (s: World, name: string, over: object = {}) =>
    s.list.addMany([
      {
        name,
        color: '#ffffff',
        opacity: 1,
        texture: { image: PICTURE, width: 2400, height: 1200, average: '#8a4b2c' },
        ...over,
      },
    ]);

  it('Listing textures before Textures was ever opened: the eight starter textures, by group, and the model unchanged', async () => {
    const s = withList();
    const position = s.history.position;
    const before = state(s.model);
    const first = await s.call<Listed>('list_textures');
    expect(first.count).toBe(8);
    expect(first.textures.map((t) => `${t.name} (${t.group})`)).toEqual([
      'Oak (Wood)',
      'Pine (Wood)',
      'Red brick (Masonry)',
      'Ceramic tile (Tile)',
      'Granite (Stone)',
      'Concrete (Surfaces)',
      'Brushed steel (Metal)',
      'Fabric (Fabric)',
    ]);
    expect(first.textures[0]).toEqual({
      id: 'starter-oak',
      name: 'Oak',
      group: 'Wood',
      width: 1200,
      height: 600,
      turned: false,
      color: expect.stringMatching(/^#[0-9a-f]{6}$/),
    });
    expect(first).not.toHaveProperty('note');
    expect(await s.call('list_textures')).toEqual(first);
    expect(s.history.position).toBe(position);
    expect(state(s.model)).toBe(before);
    expect(JSON.stringify(first)).not.toContain('data:');
  });

  it('a texture the person added is listed with its size, in its group, and without its picture', async () => {
    const s = withList();
    await addPicture(s, 'cladding', { group: 'Roofing' });
    await addPicture(s, 'plain', { texture: { image: `${PICTURE}AAAA`, width: 500, height: 500 } });
    const listed = await s.call<Listed>('list_textures');
    const names = listed.textures.map((t) => t.name);
    // After the known groups, the own groups by name, then Other.
    expect(names.slice(-2)).toEqual(['cladding', 'plain']);
    expect(listed.textures.find((t) => t.name === 'cladding')).toMatchObject({
      group: 'Roofing',
      width: 2400,
      height: 1200,
      color: '#8a4b2c',
    });
    expect(listed.textures.find((t) => t.name === 'plain')!.group).toBeNull();
    expect(JSON.stringify(listed)).not.toContain('/9j/');
  });

  it('a tinted or translucent texture says so', async () => {
    const s = withList(false);
    await addPicture(s, 'smoked', { color: '#303030', opacity: 0.5 });
    const [smoked] = (await s.call<Listed>('list_textures')).textures;
    expect(smoked).toMatchObject({ name: 'smoked', tint: '#303030', opacity: 0.5 });
  });

  it('an empty list says the person can add textures in the Materials panel', async () => {
    const s = withList(false);
    const listed = await s.call<Listed>('list_textures');
    expect(listed.count).toBe(0);
    expect(listed.textures).toEqual([]);
    expect(listed.note).toMatch(/Materials panel/);
  });

  it('Oak floor: a material from the list, by name in any case, painted on a face, is one undo step and as the list has it', async () => {
    const s = withList();
    const face = (await s.call('draw_rectangle', { corner: [0, 0, 0], side_a: [3000, 0, 0], side_b: [0, 2000, 0] }))
      .created.faces[0]!.id;
    const made = await s.call<EditReport & { material: string }>('create_material', {
      name: 'Oak floor',
      texture: 'oak',
    });
    s.history.undo(); // the whole reply is one step
    expect(s.model.registry.materials.has(made.material)).toBe(false);
    s.history.redo();
    const oak = s.model.registry.materials.get(made.material)!;
    expect(oak).toMatchObject({ name: 'Oak floor', color: '#ffffff', opacity: 1, group: 'Wood' });
    expect(oak.texture).toMatchObject({ width: 1200, height: 600 });
    expect(oak.texture).toHaveProperty('image');
    expect(oak.texture).not.toHaveProperty('turned');
    await s.call('paint', { material: made.material, faces: [face] });
    expect(s.model.root.faces.get(face)!.frontMaterial).toBe(made.material);
    s.history.undo();
    s.history.undo();
    expect(s.model.registry.materials.has(made.material)).toBe(false);
  });

  it('takes the texture by its id as well, with the colour and opacity of the list', async () => {
    const s = withList(false);
    await addPicture(s, 'smoked', { color: '#303030', opacity: 0.5 });
    const id = await idOf(s, 'smoked');
    const { material } = await s.call<{ material: string }>('create_material', { name: 'Smoked glass', texture: id });
    expect(s.model.registry.materials.get(material)).toMatchObject({ color: '#303030', opacity: 0.5 });
    const own = await s.call<{ material: string }>('create_material', {
      name: 'Clear',
      texture: id,
      color: '#ffffff',
      opacity: 1,
    });
    expect(s.model.registry.materials.get(own.material)).toMatchObject({ color: '#ffffff', opacity: 1 });
  });

  it('Larger bricks, turned: size and turn are kept, and Red brick in the list is unchanged', async () => {
    const s = withList();
    const brick = await idOf(s, 'Red brick');
    const before = JSON.stringify(s.list.list());
    const { material } = await s.call<{ material: string }>('create_material', {
      name: 'Big brick',
      texture: brick,
      texture_width: 430,
      texture_height: 130,
      texture_turned: true,
    });
    expect(s.model.registry.materials.get(material)!.texture).toMatchObject({ width: 430, height: 130, turned: true });
    expect(JSON.stringify(s.list.list())).toBe(before);
  });

  it('turns a texture off that the list has turned, when asked', async () => {
    const s = withList(false);
    const turned = { texture: { image: PICTURE, width: 100, height: 200, turned: true as const } };
    await addPicture(s, 'sideways', turned);
    const kept = await s.call<{ material: string }>('create_material', { name: 'As listed', texture: 'sideways' });
    expect(s.model.registry.materials.get(kept.material)!.texture).toMatchObject({ turned: true });
    const off = await s.call<{ material: string }>('create_material', {
      name: 'Upright',
      texture: 'sideways',
      texture_turned: false,
    });
    expect(s.model.registry.materials.get(off.material)!.texture).not.toHaveProperty('turned');
  });

  it('a colour with a texture tints it', async () => {
    const s = withList();
    const { material } = await s.call<{ material: string }>('create_material', {
      name: 'Dark oak',
      texture: 'oak',
      color: '#808080',
    });
    expect(s.model.registry.materials.get(material)!.color).toBe('#808080');
  });

  it('Unknown texture: the message says how to list the textures and nothing is added', async () => {
    const s = withList();
    const before = state(s.model);
    const message = await s.fail('create_material', { name: 'Plastic', texture: 'plastic' });
    expect(message).toContain('There is no texture "plastic"');
    expect(message).toContain('list_textures');
    expect(state(s.model)).toBe(before);
  });

  it('a name that two textures have fails and gives their ids', async () => {
    const s = withList(false);
    await addPicture(s, 'Walnut');
    await addPicture(s, 'walnut', { texture: { image: `${PICTURE}AAAA`, width: 1, height: 1 } });
    const ids = (await s.call<Listed>('list_textures')).textures.map((t) => t.id);
    expect(ids).toHaveLength(2);
    const before = state(s.model);
    const message = await s.fail('create_material', { name: 'Floor', texture: 'WALNUT' });
    for (const id of ids) expect(message).toContain(id);
    expect(state(s.model)).toBe(before);
    // Each is still there by its id.
    expect(
      (await s.call<{ material: string }>('create_material', { name: 'Floor', texture: ids[0] })).material,
    ).toBeTruthy();
  });

  it('No colour and no texture, a size without a texture, and a size of zero are errors that change nothing', async () => {
    const s = withList();
    const before = state(s.model);
    expect(await s.fail('create_material', { name: 'Nothing' })).toMatch(/colour .* or a texture is needed/);
    expect(await s.fail('create_material', { name: 'Sized', color: '#ff0000', texture_width: 300 })).toMatch(
      /needs a texture/,
    );
    expect(await s.fail('create_material', { name: 'Flat', texture: 'oak', texture_width: 0 })).toMatch(
      /width must be above zero/,
    );
    expect(await s.fail('create_material', { name: 'Neg', texture: 'oak', texture_height: -5 })).toMatch(
      /height must be above zero/,
    );
    expect(state(s.model)).toBe(before);
  });

  it('Same again returns the first material; a name taken by a different texture fails and names it', async () => {
    const s = withList();
    const first = await s.call<{ material: string }>('create_material', { name: 'Oak floor', texture: 'oak' });
    const count = s.model.registry.materials.size;
    const second = await s.call<{ material: string; changed: boolean }>('create_material', {
      name: 'Oak floor',
      texture: 'oak',
    });
    expect(second).toMatchObject({ material: first.material, changed: false });
    expect(s.model.registry.materials.size).toBe(count);
    const before = state(s.model);
    const message = await s.fail('create_material', { name: 'Oak floor', texture: 'pine' });
    expect(message).toContain(first.material);
    expect(await s.fail('create_material', { name: 'Oak floor', texture: 'oak', texture_width: 100 })).toContain(
      first.material,
    );
    expect(await s.fail('create_material', { name: 'Oak floor', texture: 'oak', texture_turned: true })).toContain(
      first.material,
    );
    expect(state(s.model)).toBe(before);
  });

  it('Reading materials: a textured one shows its texture, group, size and turn, a plain one none', async () => {
    const s = withList();
    await s.call('create_material', { name: 'Oak floor', texture: 'oak', texture_turned: true });
    const plain = (await s.call<{ material: string }>('create_material', { name: 'Red', color: '#ff0000' })).material;
    const listed = await items(s);
    const oak = listed.find((m) => (m as Item & { name?: string }).name === 'Oak floor')!;
    expect(oak).toMatchObject({
      texture: 'image',
      group: 'Wood',
      texture_turned: true,
      texture_width: expect.any(Number),
      texture_height: expect.any(Number),
    });
    expect(listed.find((m) => m.id === plain)).not.toHaveProperty('texture');
    expect(listed.find((m) => m.id === plain)).not.toHaveProperty('group');
    expect(JSON.stringify(listed)).not.toContain('data:');
  });

  it("Reading materials: an older model's built-in oak shows its id and the group Wood", async () => {
    const s = withList();
    s.history.run('Older file', (e) => {
      const m = e.addMaterial('Floor', '#ffffff');
      e.updateMaterial(m.id, { texture: { pattern: 'oak', width: 2240, height: 560 } });
    });
    const older = (await items(s)).find((m) => m.texture === 'oak')!;
    expect(older).toMatchObject({ texture: 'oak', group: 'Wood', texture_width: 2240, texture_turned: false });
  });

  it('Reading materials: an imported image shows as "image" with its size and turn, and no image data', async () => {
    const s = withList();
    s.history.run('Import Texture', (e) => {
      const m = e.addMaterial('Panel', '#ffffff');
      e.updateMaterial(m.id, {
        texture: { image: PICTURE, width: 2400, height: 1200, turned: true, average: '#8a4b2c' },
        group: 'Cladding',
      });
    });
    const listed = await items(s);
    const panel = listed.find((m) => m.texture === 'image')!;
    expect(panel).toMatchObject({
      texture: 'image',
      group: 'Cladding',
      texture_width: 2400,
      texture_height: 1200,
      texture_turned: true,
    });
    expect(JSON.stringify(listed)).not.toContain('data:');
    expect(JSON.stringify(listed)).not.toContain('/9j/');
    expect(JSON.stringify(listed)).not.toContain('not drawn');
  });

  it('create_material cannot make a material from "image": it is not a texture of the list', async () => {
    const s = withList();
    expect(await s.fail('create_material', { name: 'Photo', texture: 'image' })).toContain('list_textures');
  });

  it('a host with no list gives no textures', async () => {
    const s = setup();
    expect((await s.call<Listed>('list_textures')).count).toBe(0);
    expect(await s.fail('create_material', { name: 'Floor', texture: 'oak' })).toContain('list_textures');
  });

  it('the chat describes the calls', () => {
    const f = (mm: number) => `${mm}`;
    expect(describeCall('list_textures', {}, f)).toBe('List the textures');
    expect(describeCall('create_material', { name: 'Oak floor', texture: 'oak' }, f)).toBe(
      'New material "Oak floor" (oak)',
    );
  });
});
