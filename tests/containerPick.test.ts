import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { addEdge } from '../src/core/ops/addEdge';
import { makeComponent, placeInstance } from '../src/core/ops/component';
import { makeGroup } from '../src/core/ops/group';
import { selectAllIds } from '../src/core/ops/query';
import { Model } from '../src/core/Model';
import { SelectTool } from '../src/tools/SelectTool';
import { P, World } from './helpers';

const T = (x: number, y = 0, z = 0) => new Matrix4().makeTranslation(x, y, z);
const ALL = { vertices: true, edges: true, faces: true };
const NODES = { vertices: false, edges: true, faces: true, nodes: true };

function rect(e: Entities, x0: number, y0: number, x1: number, y1: number): void {
  addEdge(e, P(x0, y0), P(x1, y0));
  addEdge(e, P(x1, y0), P(x1, y1));
  addEdge(e, P(x1, y1), P(x0, y1));
  addEdge(e, P(x0, y1), P(x0, y0));
}

function worldWithGroup() {
  const w = new World('top');
  rect(w.model.root, 0, 0, 800, 800);
  const group = w.model.root.addGroup(T(2000, 0, 0));
  rect(group.entities, 0, 0, 1000, 1000);
  w.model.notify(w.model.root.takeChanges());
  return { w, group };
}

/** A closed box of side `s` from the origin, made into a group in the root. */
function boxGroup(w: World, s: number): void {
  w.history.run('Box', (e) => {
    const loop = (z: number) => {
      addEdge(e, P(0, 0, z), P(s, 0, z));
      addEdge(e, P(s, 0, z), P(s, s, z));
      addEdge(e, P(s, s, z), P(0, s, z));
      addEdge(e, P(0, s, z), P(0, 0, z));
    };
    loop(0);
    loop(s);
    for (const [x, y] of [
      [0, 0],
      [s, 0],
      [s, s],
      [0, s],
    ] as const)
      addEdge(e, P(x, y, 0), P(x, y, s));
    makeGroup(e, [...e.edges.values()], [...e.faces.values()]);
  });
}

function infer(w: World, at: Vector3, filter = ALL) {
  const px = w.px(at);
  const pick = w.picker.pick(px.x, px.y, 6, filter);
  return w.inference.infer(pick, px.x, px.y, { start: null }, { radius: 6, lockHeld: false, time: w.now })!;
}

describe('picking containers', () => {
  it('a click on a face inside a group selects the group', () => {
    const { w, group } = worldWithGroup();
    w.use(new SelectTool());
    w.click(P(2500, 500));
    expect([...w.selection.groups]).toEqual([group.id]);
    expect(w.selection.faces.size).toBe(0);
    w.click(P(400, 400)); // a root face selects the face
    expect(w.selection.groups.size).toBe(0);
    expect(w.selection.faces.size).toBe(1);
  });

  it('a group is also picked by its edges, and instances are picked like groups', () => {
    const { w, group } = worldWithGroup();
    const px = w.px(P(2500, 0));
    expect(w.picker.pick(px.x, px.y, 6, NODES)).toMatchObject({ kind: 'node', node: { kind: 'group', id: group.id } });
    // Without the nodes filter the same spot picks nothing.
    expect(w.picker.pick(px.x, px.y, 6, ALL).kind).toBe('none');

    w.history.run('Draw', (e) => rect(e, 4000, 0, 4500, 500));
    let instanceId = 0;
    w.history.run('Make Component', (e) => {
      const i = makeComponent(
        e,
        [...e.edges.values()].filter((x) => x.start.position.x >= 4000),
        [...e.faces.values()].filter((f) => f.outer[0]!.position.x >= 4000),
      )!;
      instanceId = i.id;
      placeInstance(e, i.definition, T(1500));
    });
    const p2 = w.px(P(5500 + 250, 250));
    expect(w.picker.pick(p2.x, p2.y, 6, NODES)).toMatchObject({ kind: 'node', node: { kind: 'instance' } });
    expect(instanceId).toBeGreaterThan(0);
  });

  it('an endpoint inside a group snaps a line drawn in the root', () => {
    const { w } = worldWithGroup();
    const r = infer(w, P(3000, 1000)); // the group's far corner, in world space
    expect(r.kind).toBe('endpoint');
    expect(r.point.distanceTo(P(3000, 1000))).toBeLessThan(1e-6);
    const mid = infer(w, P(2500, 0)); // and the midpoint of one of its edges
    expect(mid.kind).toBe('midpoint');
    expect(mid.point.distanceTo(P(2500, 0))).toBeLessThan(1e-6);
  });

  it('a corner or edge inside a group hidden behind a face is not snapped to', () => {
    // A closed 1000 mm box in a group, seen from the isometric view (+x, -y, +z).
    const w = new World('iso');
    const s = 1000;
    boxGroup(w, s);
    expect(w.model.root.groups.size).toBe(1);
    // The back bottom corner and the back vertical edge are behind the box.
    expect(infer(w, P(0, s, 0)).kind).not.toBe('endpoint');
    const back = infer(w, P(0, s, 300));
    expect(['endpoint', 'midpoint', 'onEdge']).not.toContain(back.kind);
    // The front corner and front vertical edge still snap.
    const front = infer(w, P(s, 0, 0));
    expect(front.kind).toBe('endpoint');
    expect(front.point.distanceTo(P(s, 0, 0))).toBeLessThan(1e-6);
    expect(infer(w, P(s, 0, 300)).kind).toBe('onEdge');
  });

  it('a face of a solid group is picked and snapped on, not an edge or the ground behind it', () => {
    const w = new World('iso');
    const s = 1000;
    boxGroup(w, s);
    // The top face's centre lies over the hidden back edges and the green axis.
    const at = P(s / 2, s / 2, s);
    const px = w.px(at);
    const pick = w.picker.pick(px.x, px.y, 6, NODES);
    expect(pick.kind).toBe('node');
    expect(pick.surfaceNormal?.z).toBeCloseTo(1, 6);
    expect(pick.point!.distanceTo(at)).toBeLessThan(1e-3);
    const snap = infer(w, at, NODES);
    expect(snap.kind).toBe('onFace');
    expect(snap.point.distanceTo(at)).toBeLessThan(1e-3);
  });

  it('a loose corner behind a group is not snapped to', () => {
    const w = new World('iso');
    w.draw(P(0, 2000, 0), P(500, 2000, 0)); // a loose line far behind
    w.history.run('Box', (e) => {
      addEdge(e, P(-500, 1000, -500), P(1500, 1000, -500));
      addEdge(e, P(1500, 1000, -500), P(1500, 1000, 1500));
      addEdge(e, P(1500, 1000, 1500), P(-500, 1000, 1500));
      addEdge(e, P(-500, 1000, 1500), P(-500, 1000, -500));
      const loose = [...e.edges.values()].filter((edge) => edge.start.position.y === 1000);
      makeGroup(e, loose, [...e.faces.values()]);
    });
    // A wall in a group at y = 1000 stands between the camera and the loose line's start.
    const px = w.px(P(0, 2000, 0));
    expect(w.picker.pick(px.x, px.y, 6, { vertices: true, edges: false, faces: false }).kind).toBe('none');
  });

  it('in an edit context, picks outside the group return nothing but still snap', () => {
    const { w, group } = worldWithGroup();
    w.model.setContext([group.id]);
    // The root square is outside the context: it cannot be picked.
    const out = w.px(P(400, 400));
    expect(w.picker.pick(out.x, out.y, 6, NODES).kind).toBe('none');
    // But its corner still gives an inference point, expressed in the group's space.
    const px = w.px(P(800, 800));
    const pick = w.picker.pick(px.x, px.y, 6, ALL);
    const r = w.inference.infer(pick, px.x, px.y, { start: null }, { radius: 6, lockHeld: false, time: w.now })!;
    expect(r.kind).toBe('endpoint');
    expect(r.point.distanceTo(P(800 - 2000, 800))).toBeLessThan(1e-6);
  });

  it('inside an edit context, picks and inference are in the container space', () => {
    const { w, group } = worldWithGroup();
    w.model.setContext([group.id]);
    const px = w.px(P(2500, 500)); // world position of the group's local (500, 500)
    const hit = w.picker.pick(px.x, px.y, 6, ALL);
    expect(hit.kind).toBe('face');
    expect(hit.point!.x).toBeCloseTo(500, 3);
    expect(hit.point!.y).toBeCloseTo(500, 3);
    const corner = w.px(P(3000, 1000));
    const c = w.picker.pick(corner.x, corner.y, 6, ALL);
    expect(c.kind).toBe('vertex');
    expect(c.point!.distanceTo(P(1000, 1000))).toBeLessThan(1e-6);
    const r = w.inference.infer(c, corner.x, corner.y, { start: null }, { radius: 6, lockHeld: false, time: w.now })!;
    expect(r.point.distanceTo(P(1000, 1000))).toBeLessThan(1e-6);
  });

  it('a rectangle select picks up groups', () => {
    const { w, group } = worldWithGroup();
    const a = w.px(P(1800, -200));
    const b = w.px(P(3200, 1200));
    expect(w.picker.entitiesInRect(a.x, a.y, b.x, b.y, false).nodes).toEqual([{ kind: 'group', id: group.id }]);
    const small = w.px(P(2400, 400));
    const small2 = w.px(P(2600, 600));
    expect(w.picker.entitiesInRect(small.x, small.y, small2.x, small2.y, false).nodes).toEqual([]);
    expect(w.picker.entitiesInRect(small.x, small.y, small2.x, small2.y, true).nodes).toHaveLength(1);
  });

  it('locked and hidden groups cannot be picked', () => {
    const { w, group } = worldWithGroup();
    const px = w.px(P(2500, 500));
    w.history.run('Lock', (e) => e.updateGroup(group.id, { locked: true }));
    expect(w.picker.pick(px.x, px.y, 6, NODES).kind).toBe('none');
    expect(infer(w, P(3000, 1000)).kind).toBe('endpoint'); // still snaps
    w.history.run('Unlock', (e) => e.updateGroup(group.id, { locked: false, hidden: true }));
    expect(w.picker.pick(px.x, px.y, 6, NODES).kind).toBe('none');
  });
});

describe('the surface under the pointer', () => {
  const surface = (w: World, at: Vector3, exclude: Parameters<World['picker']['surfaceAt']>[2] = []) => {
    const px = w.px(at);
    return w.picker.surfaceAt(px.x, px.y, exclude);
  };
  const corners = (loop: Vector3[]) =>
    loop
      .map((v) =>
        v
          .toArray()
          .map((c) => Math.round(c))
          .join(),
      )
      .sort()
      .join(' ');

  /** A 1000 mm square at the origin of a group inside a group, both moved, the inner one rotated. */
  function nested(outerTransform = T(2000)) {
    const w = new World('top', 2000);
    const outer = w.model.root.addGroup(outerTransform, 'Outer');
    const inner = outer.entities.addGroup(T(100, 100), 'Inner');
    rect(inner.entities, 0, 0, 1000, 1000);
    w.model.notify(w.model.root.takeChanges());
    return { w, outer, inner };
  }

  it('gives point, normal and outline of a loose face, which is the edited container’s own', () => {
    const { w } = worldWithGroup();
    const hit = surface(w, P(300, 200))!;
    expect(hit.owner).toEqual({ kind: 'own' });
    expect(hit.point.distanceTo(P(300, 200))).toBeLessThan(1e-6);
    expect(hit.normal.z).toBeCloseTo(1, 9);
    expect(hit.loops).toHaveLength(1);
    expect(corners(hit.loops[0]!)).toBe('0,0,0 0,800,0 800,0,0 800,800,0');
    expect(surface(w, P(1500, 200))).toBeNull(); // between the two squares
  });

  it('gives a face two groups deep, owned by the outer group', () => {
    const { w, outer } = nested();
    const hit = surface(w, P(2600, 600))!;
    expect(hit.owner).toEqual({ kind: 'node', node: { kind: 'group', id: outer.id }, pickable: true });
    expect(hit.point.distanceTo(P(2600, 600))).toBeLessThan(1e-6);
    expect(corners(hit.loops[0]!)).toBe('2100,100,0 2100,1100,0 3100,100,0 3100,1100,0');
  });

  it('gives the normal as it is in a rotated, unevenly scaled group', () => {
    const w = new World('top', 2000);
    // A face sloping 45° in the group's space; scaled 2,1,1 it slopes atan(1/2) in the world.
    const group = w.model.root.addGroup(new Matrix4().makeScale(2, 1, 1), 'Wide');
    const loop = [P(0, 0, 0), P(1000, 0, 1000), P(1000, 1000, 1000), P(0, 1000, 0)];
    loop.forEach((c, i) => addEdge(group.entities, c, loop[(i + 1) % 4]!));
    w.model.notify(w.model.root.takeChanges());
    const hit = surface(w, P(1000, 500, 500))!;
    expect(Math.abs(hit.normal.x)).toBeCloseTo(1 / Math.sqrt(5), 9);
    expect(Math.abs(hit.normal.z)).toBeCloseTo(2 / Math.sqrt(5), 9);
    // The point lies in the face's plane, to more than the drawn mesh's single precision.
    expect(Math.abs(hit.normal.dot(hit.point))).toBeLessThan(1e-9);
  });

  it('returns a locked group’s face, marked as not to be picked', () => {
    const { w, group } = worldWithGroup();
    w.history.run('Lock', (e) => e.updateGroup(group.id, { locked: true }));
    expect(surface(w, P(2500, 500))!.owner).toMatchObject({ kind: 'node', pickable: false });
  });

  it('passes over hidden groups and what a section plane cuts away', () => {
    const { w, group } = worldWithGroup();
    w.history.run('Hide', (e) => e.updateGroup(group.id, { hidden: true }));
    expect(surface(w, P(2500, 500))).toBeNull();
    w.history.run('Show', (e) => e.updateGroup(group.id, { hidden: false }));
    // Everything beyond x = 1500 is cut away.
    w.history.run('Section', (e) => void e.addSection([1500, 0, 0], [1, 0, 0], 'Cut', true));
    expect(surface(w, P(2500, 500))).toBeNull();
    expect(surface(w, P(300, 200))).not.toBeNull();
  });

  it('sees through what is excluded, to what is behind it', () => {
    const w = new World('top', 2000);
    rect(w.model.root, 0, 0, 800, 800);
    const above = w.model.root.addGroup(T(0, 0, 500), 'Above');
    rect(above.entities, 0, 0, 800, 800);
    w.model.notify(w.model.root.takeChanges());
    expect(surface(w, P(300, 300))!.owner).toMatchObject({ kind: 'node' });
    expect(surface(w, P(300, 300), [{ kind: 'group', id: above.id }])!.owner).toEqual({ kind: 'own' });
  });

  it('sees through the excluded group in every instance of the edited component', () => {
    const w = new World('top', 2000);
    let definition = 0;
    let child = 0;
    let first = 0;
    w.history.run('Setup', (e) => {
      rect(e, 0, 0, 1000, 1000);
      const instance = makeComponent(e, [...e.edges.values()], [...e.faces.values()])!;
      first = instance.id;
      definition = instance.definition;
      placeInstance(e, definition, T(3000));
    });
    const contents = w.model.registry.definitions.get(definition)!.entities;
    child = contents.addGroup(T(0, 0, 100), 'Lid').id;
    rect(contents.groups.get(child)!.entities, 0, 0, 500, 500);
    w.model.notify(w.model.root.takeChanges());
    w.model.setContext([first]);

    // Looked at through the edited instance's space, which is the world here.
    const lid = { kind: 'group', id: child } as const;
    expect(surface(w, P(250, 250))!.owner).toEqual({ kind: 'node', node: lid, pickable: true });
    expect(surface(w, P(250, 250), [lid])!.owner).toEqual({ kind: 'own' });
    // In the other instance: its lid is outside the context, and is seen through when excluded.
    const other = surface(w, P(3250, 250))!;
    expect(other.owner).toEqual({ kind: 'outside' });
    expect(other.point.z).toBeCloseTo(100, 6);
    expect(surface(w, P(3250, 250), [lid])!.point.z).toBeCloseTo(0, 6);
    expect(surface(w, P(3750, 750), [lid])!.owner).toEqual({ kind: 'outside' }); // its own faces stay targets
  });

  it('calls a face outside the edit context outside, in the context’s space', () => {
    const { w, group } = worldWithGroup();
    w.model.setContext([group.id]);
    const hit = surface(w, P(400, 400))!;
    expect(hit.owner).toEqual({ kind: 'outside' });
    expect(hit.point.distanceTo(P(400 - 2000, 400))).toBeLessThan(1e-6);
    expect(surface(w, P(2500, 500))!.owner).toEqual({ kind: 'own' });
  });
});

describe('Select All', () => {
  it('selects only groups and instances that can be picked', () => {
    const model = new Model();
    const e = model.root;
    /** A grouped 0.5 m square at x. */
    const square = (x: number) => {
      const corners = [P(x, 0), P(x + 500, 0), P(x + 500, 500), P(x, 500)];
      corners.forEach((c, i) => addEdge(e, c, corners[(i + 1) % 4]!));
      const inside = (v: { position: Vector3 }) => v.position.x >= x && v.position.x <= x + 500;
      const edges = [...e.edges.values()].filter((edge) => inside(edge.start) && inside(edge.end));
      const faces = [...e.faces.values()].filter((f) => f.outer.every(inside));
      return makeGroup(e, edges, faces, 'Group')!;
    };
    const visible = square(0);
    const hidden = square(1000);
    const locked = square(2000);
    const tagged = square(3000);
    e.updateGroup(hidden.id, { hidden: true });
    e.updateGroup(locked.id, { locked: true });
    const tag = e.addTag('Off');
    e.updateTag(tag.id, { visible: false });
    e.updateGroup(tagged.id, { tag: tag.id });
    const instance = makeComponent(e, [], [], 'Component', [visible.id], [])!;
    const lockedInstance = placeInstance(e, instance.definition, new Matrix4().makeTranslation(0, 2000, 0))!;
    e.updateInstance(lockedInstance.id, { locked: true });

    const ids = selectAllIds(e);
    expect(ids.groups).toEqual([]);
    expect(ids.instances).toEqual([instance.id]);
  });
});
