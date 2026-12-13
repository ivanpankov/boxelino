import { Matrix4 } from 'three';
import { describe, expect, it } from 'vitest';
import { SceneController } from '../src/app/Scenes';
import { addEdge } from '../src/core/ops/addEdge';
import { describeScenes } from '../src/ui/panels/viewModels';
import { read, write } from '../src/io/format';
import { DEFAULT_STYLE, STYLE_PRESETS, type Style } from '../src/render/Style';
import { DEFAULT_SUN, type Sun } from '../src/render/sun';
import { P, World } from './helpers';

/** A world with a tag, a group on it, two section planes and a scene controller over plain view state. */
function setup() {
  const w = new World('iso');
  w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
  let tag = 0;
  let groupId = 0;
  w.history.run('Setup', (e) => {
    tag = e.addTag('Furniture').id;
    const g = e.addGroup(new Matrix4().makeTranslation(2000, 0, 0), 'Chair');
    g.tag = tag;
    groupId = g.id;
    for (const [a, b] of [
      [P(0, 0), P(500, 0)],
      [P(500, 0), P(500, 500)],
      [P(500, 500), P(0, 0)],
    ] as const)
      addEdge(g.entities, a, b);
  });
  let first = 0;
  let second = 0;
  w.history.run('Planes', (e) => {
    first = e.addSection([0, 0, 500], [0, 0, 1], 'Plan', true).id;
    second = e.addSection([500, 0, 0], [1, 0, 0], 'Side', false).id;
  });
  const view = { style: { ...DEFAULT_STYLE } as Style, sun: { ...DEFAULT_SUN } as Sun };
  const scenes = new SceneController({
    model: w.model,
    history: w.history,
    camera: w.camera,
    style: () => view.style,
    setStyle: (s) => void (view.style = { ...s }),
    sun: () => view.sun,
    setSun: (s) => void (view.sun = { ...s }),
  });
  /** Runs the camera animation to its end. */
  const finish = () => {
    w.camera.tick(0);
    w.camera.tick(10_000);
  };
  return { w, view, scenes, tag, groupId, first, second, finish };
}

const sameAngle = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < 1e-9;

describe('scene data', () => {
  it('adds, updates, renames, deletes and reorders scenes, each one undo step', () => {
    const { w, scenes } = setup();
    const a = scenes.add()!;
    expect(w.history.undoLabel).toBe('Add Scene');
    const b = scenes.add()!;
    expect(scenes.scenes.map((s) => s.name)).toEqual(['Scene 1', 'Scene 2']);

    expect(scenes.rename(a, 'Front')).toBe(true);
    expect(scenes.scenes[0]!.name).toBe('Front');
    w.history.undo();
    expect(scenes.scenes[0]!.name).toBe('Scene 1');
    w.history.redo();

    expect(scenes.move(b, -1)).toBe(true);
    expect(scenes.scenes.map((s) => s.id)).toEqual([b, a]);
    expect(scenes.move(b, -1)).toBe(false); // already first
    w.history.undo();
    expect(scenes.scenes.map((s) => s.id)).toEqual([a, b]);

    expect(scenes.remove(a)).toBe(true);
    expect(scenes.scenes.map((s) => s.id)).toEqual([b]);
    w.history.undo();
    expect(scenes.scenes.map((s) => s.name)).toEqual(['Front', 'Scene 2']);
    w.history.undo(); // the rename
    w.history.undo(); // the second add
    expect(scenes.scenes.map((s) => s.id)).toEqual([a]);
  });

  it('Update stores the new view, and one undo restores the old one', () => {
    const { w, scenes } = setup();
    const id = scenes.add()!;
    const before = structuredClone(scenes.scenes[0]!.camera);
    w.camera.setView('top', false);
    w.camera.setProjection('parallel');
    expect(scenes.update(id)).toBe(true);
    expect(scenes.scenes[0]!.camera.mode).toBe('parallel');
    expect(scenes.scenes[0]!.camera.elevation).toBeGreaterThan(1.5);
    expect(w.history.undoLabel).toBe('Update Scene');
    w.history.undo();
    expect(scenes.scenes[0]!.camera).toEqual(before);
  });

  it('two scenes survive a save with the same contents, and an older file has none', () => {
    const { w, scenes, view } = setup();
    scenes.add();
    view.style = { ...STYLE_PRESETS.find((p) => p.name === 'X-ray')!.style };
    view.sun = { ...DEFAULT_SUN, shadows: true, minutes: 600 };
    w.camera.setView('top', false);
    scenes.add();
    const viewState = {
      unit: 'm' as const,
      precision: { mm: 0, cm: 1, m: 3 },
      camera: { ...w.camera.savedView() },
      style: view.style,
      sun: view.sun,
    };
    const { model } = read(write(w.model, viewState));
    expect(model.registry.scenes).toEqual(w.model.registry.scenes);
    expect(model.registry.scenes).toHaveLength(2);
    expect(model.registry.scenes[1]!.style.xray).toBe(true);
    expect(model.registry.scenes[1]!.sun.shadows).toBe(true);

    const old = JSON.parse(write(w.model, viewState)) as Record<string, unknown>;
    old.version = 1;
    delete old.scenes;
    expect(read(JSON.stringify(old)).model.registry.scenes).toEqual([]);
  });
});

describe('applying a scene', () => {
  it('restores camera, projection, style, tag visibility, section and sun exactly', () => {
    const { w, view, scenes, tag, first, second, finish } = setup();
    // The scene: a parallel top view, X-ray, the tag hidden, the side plane active, a winter sun.
    w.camera.setView('top', false);
    w.camera.setProjection('parallel');
    view.style = { ...DEFAULT_STYLE, xray: true };
    view.sun = { ...DEFAULT_SUN, date: '2026-12-21', shadows: true };
    w.history.run('Hide', (e) => e.updateTag(tag, { visible: false }));
    w.history.run('Activate', (e) => e.updateSection(second, { active: true }));
    const id = scenes.add()!;
    const saved = structuredClone(scenes.scenes[0]!);

    // Change everything back.
    w.camera.setView('iso', false);
    w.camera.setProjection('perspective');
    w.camera.zoom(2, 450, 350);
    view.style = { ...DEFAULT_STYLE };
    view.sun = { ...DEFAULT_SUN };
    w.history.run('Show', (e) => e.updateTag(tag, { visible: true }));
    w.history.run('Activate', (e) => e.updateSection(first, { active: true }));
    const undoBefore = w.history.undoLabel;

    expect(scenes.apply(id)).toBe(true);
    expect(w.camera.animating).toBe(true); // the camera animates to the view
    expect(w.camera.mode).toBe('parallel');
    finish();
    const s = w.camera.state;
    expect(s.target.toArray()).toEqual(saved.camera.target);
    expect(sameAngle(s.yaw, saved.camera.yaw)).toBe(true);
    expect(s.elevation).toBe(saved.camera.elevation);
    expect(s.distance).toBeCloseTo(saved.camera.distance, 9);
    expect(view.style).toEqual(saved.style);
    expect(view.sun).toEqual(saved.sun);
    expect(w.model.registry.tags.get(tag)!.visible).toBe(false);
    expect(w.model.root.activeSection?.id).toBe(second);
    expect(w.model.root.sections.get(first)!.active).toBe(false);
    // Applying a scene is not an undo step.
    expect(w.history.undoLabel).toBe(undoBefore);
    expect(scenes.current).toBe(id);
  });

  it('a hidden tag and a parallel top view come back, and a scene with no active plane turns planes off', () => {
    const { w, scenes, tag, finish } = setup();
    w.history.run('No planes', (e) => {
      for (const p of [...e.sections.values()]) e.updateSection(p.id, { active: false });
    });
    w.camera.setView('top', false);
    w.camera.setProjection('parallel');
    w.history.run('Hide', (e) => e.updateTag(tag, { visible: false }));
    const id = scenes.add()!;
    w.camera.setView('front', false);
    w.camera.setProjection('perspective');
    w.history.run('Show', (e) => e.updateTag(tag, { visible: true }));
    w.history.run('Plan', (e) => e.updateSection([...e.sections.keys()][0]!, { active: true }));

    const drawnInGroups = () => {
      let n = 0;
      w.renderer.object.children[1]!.traverse((o) => {
        if (o.userData.kind === 'faces') n++;
      });
      return n;
    };
    expect(drawnInGroups()).toBeGreaterThan(0);

    scenes.apply(id);
    finish();
    expect(w.camera.mode).toBe('parallel');
    expect(w.camera.state.elevation).toBeGreaterThan(1.5);
    expect(w.model.registry.tags.get(tag)!.visible).toBe(false);
    expect(w.model.root.activeSection).toBeUndefined();
    // The renderer followed: the group on the hidden tag is not drawn.
    expect(drawnInGroups()).toBe(0);
  });
});

describe('scene tab strip', () => {
  it('lists the scenes in order and marks the current one', () => {
    const { scenes } = setup();
    const a = scenes.add()!;
    const b = scenes.add()!;
    expect(describeScenes(scenes.scenes, scenes.current)).toEqual([
      { id: a, name: 'Scene 1', current: false },
      { id: b, name: 'Scene 2', current: true },
    ]);
    scenes.apply(a, false);
    expect(describeScenes(scenes.scenes, scenes.current).map((t) => t.current)).toEqual([true, false]);
    scenes.remove(a);
    expect(scenes.current).toBeNull();
    expect(describeScenes(scenes.scenes, scenes.current)).toEqual([{ id: b, name: 'Scene 2', current: false }]);
  });

  it('deselects the current scene without touching the scenes or the view', () => {
    const { scenes } = setup();
    const a = scenes.add()!;
    scenes.add();
    scenes.apply(a, false);
    scenes.deselect();
    expect(scenes.current).toBeNull();
    expect(scenes.scenes).toHaveLength(2);
    expect(describeScenes(scenes.scenes, scenes.current).some((t) => t.current)).toBe(false);
  });
});
