import { Matrix4, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { addEdge } from '../src/core/ops/addEdge';
import { makeComponent, placeInstance } from '../src/core/ops/component';
import { makeGroup } from '../src/core/ops/group';
import { pushPull } from '../src/core/ops/pushPull';
import { EraserTool } from '../src/tools/EraserTool';
import { MoveTool } from '../src/tools/MoveTool';
import { RotateTool } from '../src/tools/RotateTool';
import { ScaleTool } from '../src/tools/ScaleTool';
import { SelectTool } from '../src/tools/SelectTool';
import { ToolManager } from '../src/tools/ToolManager';
import { P, World } from './helpers';

const T = (x: number, y = 0, z = 0) => new Matrix4().makeTranslation(x, y, z);

function rect(e: Entities, x0: number, y0: number, x1: number, y1: number): void {
  addEdge(e, P(x0, y0), P(x1, y0));
  addEdge(e, P(x1, y0), P(x1, y1));
  addEdge(e, P(x1, y1), P(x0, y1));
  addEdge(e, P(x0, y1), P(x0, y0));
}

function worldWithGroup() {
  const w = new World('top');
  const group = w.model.root.addGroup(T(2000, 0, 0));
  rect(group.entities, 0, 0, 1000, 1000);
  w.model.notify(w.model.root.takeChanges());
  return { w, group };
}

const translation = (m: Matrix4) =>
  [m.elements[12]!, m.elements[13]!, m.elements[14]!].map((v) => Math.round(v * 1e6) / 1e6);

describe('edit contexts in the Select tool', () => {
  it('double-click enters a group; Esc with nothing selected leaves; a click on nothing leaves too', () => {
    const { w, group } = worldWithGroup();
    w.use(new SelectTool());
    w.click(P(2500, 500), { clickCount: 2 });
    expect(w.model.activeContext).toEqual([group.id]);
    expect(w.selection.size).toBe(0);

    w.tool!.cancel(); // Esc
    expect(w.model.activeContext).toEqual([]);

    w.click(P(2500, 500), { clickCount: 2 });
    expect(w.model.activeContext).toEqual([group.id]);
    w.click(P(100, 3000)); // nothing there
    expect(w.model.activeContext).toEqual([]);
  });

  it('a first Esc clears the selection and only the second leaves', () => {
    const { w, group } = worldWithGroup();
    w.use(new SelectTool());
    w.model.setContext([group.id]);
    w.click(P(2500, 500)); // selects the face inside the group
    expect(w.selection.faces.size).toBe(1);
    w.tool!.cancel();
    expect(w.selection.size).toBe(0);
    expect(w.model.activeContext).toEqual([group.id]);
    w.tool!.cancel();
    expect(w.model.activeContext).toEqual([]);
  });

  it('an assistant edit abandons the Select tool without clearing the selection or leaving the group', () => {
    const { w, group } = worldWithGroup();
    const select = new SelectTool();
    w.use(select);
    const manager = new ToolManager(
      { setLeftDragMode: () => {}, setTouchStyle: () => {}, setContextMenu: () => {} } as never,
      w.ctx,
    );
    manager.register(select);
    manager.activate(select.id);
    w.model.setContext([group.id]);

    manager.abandon(); // nothing selected: Esc would leave the group
    expect(w.model.activeContext).toEqual([group.id]);

    w.click(P(2500, 500));
    expect(w.selection.faces.size).toBe(1);
    manager.abandon(); // something selected: Esc would clear it
    expect(w.selection.faces.size).toBe(1);
    expect(w.model.activeContext).toEqual([group.id]);
  });

  it('switching from Select to another tool keeps the selection and the open group', () => {
    const { w, group } = worldWithGroup();
    const select = new SelectTool();
    w.use(select);
    const manager = new ToolManager(
      { setLeftDragMode: () => {}, setTouchStyle: () => {}, setContextMenu: () => {} } as never,
      w.ctx,
    );
    manager.register(select);
    manager.register(new MoveTool());
    manager.activate(select.id);
    w.model.setContext([group.id]);

    manager.activate('move'); // nothing selected: the group stays open
    expect(w.model.activeContext).toEqual([group.id]);

    manager.activate(select.id);
    w.click(P(2500, 500));
    expect(w.selection.faces.size).toBe(1);
    manager.activate('move'); // the selection carries over to the next tool
    expect(w.selection.faces.size).toBe(1);
    expect(w.model.activeContext).toEqual([group.id]);
  });

  it('undo works across entering and leaving a context', () => {
    const { w, group } = worldWithGroup();
    w.model.setContext([group.id]);
    w.history.run('Line', (e) => rect(e, 2000, 0, 2500, 500));
    expect(group.entities.faces.size).toBe(2);
    w.model.setContext([]);
    w.history.undo();
    expect(group.entities.faces.size).toBe(1);
    w.history.redo();
    expect(group.entities.faces.size).toBe(2);
  });
});

describe('editing one component instance updates the others', () => {
  it('push/pull a face in one instance changes both', () => {
    const w = new World('top');
    w.history.run('Draw', (e) => rect(e, 0, 0, 1000, 1000));
    let first = 0;
    w.history.run('Make Component', (e) => {
      const i = makeComponent(e, e.edges.values(), e.faces.values())!;
      first = i.id;
      placeInstance(e, i.definition, T(3000));
    });
    const triangles = () =>
      [...w.renderer.object.children[1]!.children].flatMap((node) => {
        const out: number[] = [];
        node.traverse((o) => {
          if (o instanceof Mesh && o.userData.kind === 'faces') out.push(o.geometry.index!.count); // 3 per triangle
        });
        return out;
      });
    expect(triangles()).toEqual([6, 6]);

    w.model.setContext([first]);
    w.history.run('Push/Pull', (e) => {
      pushPull(e, [...e.faces.values()][0]!, 500);
    });
    const counts = triangles();
    expect(counts).toHaveLength(2);
    expect(counts[0]).toBe(counts[1]);
    expect(counts[0]).toBe(6 * 6); // six faces now: a box
    // Leaving the context shows the same: both instances draw the extruded shape.
    w.model.setContext([]);
    expect(triangles()[0]).toBe(triangles()[1]);
    expect(w.renderer.bounds()!.max.z).toBeCloseTo(500, 6);
  });
});

describe('transform tools on groups', () => {
  it('Move changes only the group transform', () => {
    const { w, group } = worldWithGroup();
    const before = [...group.entities.vertices.values()].map((v) => v.position.toArray());
    w.selection.set([], [], [group.id]);
    w.use(new MoveTool());
    w.click(P(100, 3000));
    w.click(P(100, 3500));
    expect(translation(group.transform)).toEqual([2000, 500, 0]);
    expect([...group.entities.vertices.values()].map((v) => v.position.toArray())).toEqual(before);
    w.history.undo();
    expect(translation(group.transform)).toEqual([2000, 0, 0]);
  });

  it('Move with Ctrl copies a group into an independent group, and an instance into a shared one', () => {
    const { w, group } = worldWithGroup();
    w.selection.set([], [], [group.id]);
    w.use(new MoveTool());
    w.tool!.onAction?.({ type: 'toggleCopy' });
    w.click(P(100, 3000));
    w.click(P(100, 4000));
    const groups = [...w.model.root.groups.values()];
    expect(groups).toHaveLength(2);
    const copy = groups.find((g) => g !== group)!;
    expect(copy.entities).not.toBe(group.entities);
    expect(translation(copy.transform)).toEqual([2000, 1000, 0]);
    rect(copy.entities, 2000, 0, 2500, 500);
    expect(group.entities.faces.size).toBe(1); // the original is not affected by editing the copy

    w.history.run('Make Component', (e) => {
      e.removeGroup(copy.id);
      rect(e, 0, 5000, 500, 5500);
      makeComponent(e, e.edges.values(), e.faces.values());
    });
    const instance = [...w.model.root.instances.values()][0]!;
    w.selection.set([], [], [], [instance.id]);
    w.tool!.cancel();
    w.use(new MoveTool());
    w.tool!.onAction?.({ type: 'toggleCopy' });
    w.click(P(100, 7000));
    w.click(P(100, 7500));
    const instances = [...w.model.root.instances.values()];
    expect(instances).toHaveLength(2);
    expect(instances[0]!.definition).toBe(instances[1]!.definition);
  });

  it('Rotate turns a group by changing its transform', () => {
    const { w, group } = worldWithGroup();
    w.selection.set([], [], [group.id]);
    const tool = new RotateTool();
    w.use(tool);
    w.click(P(2000, 0));
    w.click(P(3000, 0));
    expect(tool.onVcbInput('90')).toBe(true);
    const b = w.renderer.bounds()!;
    expect(b.min.x).toBeCloseTo(1000, 3);
    expect(b.max.x).toBeCloseTo(2000, 3);
    expect(b.max.y).toBeCloseTo(1000, 3);
  });

  it('Scale doubles a group about the opposite grip', () => {
    const { w, group } = worldWithGroup();
    w.selection.set([], [], [group.id]);
    const tool = new ScaleTool();
    w.use(tool);
    w.click(P(3000, 1000)); // the far corner grip
    expect(tool.onVcbInput('2')).toBe(true);
    const b = w.renderer.bounds()!;
    expect(b.min.x).toBeCloseTo(2000, 3);
    expect(b.max.x).toBeCloseTo(4000, 3);
    expect(b.max.y).toBeCloseTo(2000, 3);
    expect(group.entities.vertices.size).toBe(4);
  });
});

describe('Eraser on groups', () => {
  it('removes the group, and undo brings it back with its contents', () => {
    const { w, group } = worldWithGroup();
    w.use(new EraserTool());
    w.click(P(2500, 0)); // one of its edges
    expect(w.model.root.groups.size).toBe(0);
    w.history.undo();
    expect(w.model.root.groups.get(group.id)!.entities.faces.size).toBe(1);
  });
});

describe('making groups from a selection', () => {
  it('wraps existing groups together', () => {
    const { w, group } = worldWithGroup();
    const other = w.model.root.addGroup(T(5000));
    rect(other.entities, 0, 0, 100, 100);
    let made = 0;
    w.history.run('Make Group', (e) => {
      made = makeGroup(e, [], [], 'Both', [group.id, other.id])!.id;
    });
    expect(w.model.root.groups.size).toBe(1);
    const outer = w.model.root.groups.get(made)!;
    expect(outer.entities.groups.size).toBe(2);
    expect([...outer.entities.groups.values()].map((g) => translation(g.transform)[0]).sort()).toEqual([2000, 5000]);
  });
});
