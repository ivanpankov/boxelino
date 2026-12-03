import { Matrix4 } from 'three';
import { describe, expect, it } from 'vitest';
import { groupIds } from '../src/app/edits';
import { History } from '../src/commands/History';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { addPolyline } from '../src/core/ops/addPolyline';
import { eraseEdges } from '../src/core/ops/erase';
import { transformVertices } from '../src/core/ops/transform';
import { snapshotModel } from '../src/core/serialize';
import { P } from './helpers';

function setup() {
  const model = new Model();
  const history = new History(model);
  const notified: number[] = [];
  model.onChange((cs) => notified.push(cs.added.edges.size));
  return { model, history, notified };
}

const square = (e: Parameters<typeof addEdge>[0]) => {
  addEdge(e, P(0, 0), P(1000, 0));
  addEdge(e, P(1000, 0), P(1000, 1000));
  addEdge(e, P(1000, 1000), P(0, 1000));
  addEdge(e, P(0, 1000), P(0, 0));
};

describe('History', () => {
  it('stores touched-entity diffs and reports a local undo change set', () => {
    const { model, history } = setup();
    square(model.root);
    model.root.takeChanges();
    const vertex = [...model.root.vertices.values()][0]!;
    const before = vertex.position.clone();
    let undoReset = true;
    let undoModifiedVertices = 0;
    const unsubscribe = model.onChange((changes) => {
      if (!changes.reset && changes.modified.vertices.size) {
        undoReset = changes.reset;
        undoModifiedVertices = changes.modified.vertices.size;
      }
    });

    history.run('Move', (entities) => {
      const current = entities.vertices.get(vertex.id)!;
      transformVertices(entities, [current], new Matrix4().makeTranslation(0, 0, 500));
    });
    expect(vertex.position.z).toBe(500);
    history.undo();
    expect(model.root.vertices.get(vertex.id)!.position.equals(before)).toBe(true);
    expect(undoReset).toBe(false);
    expect(undoModifiedVertices).toBe(1);
    history.redo();
    expect(model.root.vertices.get(vertex.id)!.position.z).toBe(500);
    unsubscribe();
  });

  it('undoes and redoes curve metadata with its edges', () => {
    const { model, history } = setup();
    history.run('Curve', (entities) => {
      addPolyline(entities, [P(0, 0), P(100, 0), P(100, 100)], {
        closed: false,
        curve: { kind: 'arc', center: P(50, 50), normal: P(0, 0, 1), radius: 50 },
      });
    });
    expect(model.root.curves.size).toBe(1);
    const curveId = [...model.root.curves.keys()][0]!;
    expect([...model.root.edges.values()].every((edge) => edge.curveId === curveId)).toBe(true);
    history.undo();
    expect(model.root.curves.size).toBe(0);
    expect(model.root.edges.size).toBe(0);
    history.redo();
    expect(model.root.curves.has(curveId)).toBe(true);
    expect([...model.root.edges.values()].every((edge) => edge.curveId === curveId)).toBe(true);
  });

  it('undoes and redoes a command, restoring faces and edges', () => {
    const { model, history } = setup();
    history.run('Square', square);
    expect(model.root.faces.size).toBe(1);
    history.undo();
    expect(model.root.faces.size).toBe(0);
    expect(model.root.edges.size).toBe(0);
    history.redo();
    expect(model.root.faces.size).toBe(1);
    expect(model.root.edges.size).toBe(4);
  });

  it('keeps entity ids stable across undo and redo', () => {
    const { model, history } = setup();
    history.run('Square', square);
    const ids = [...model.root.faces.keys()];
    history.undo();
    history.redo();
    expect([...model.root.faces.keys()]).toEqual(ids);
  });

  it('does not record a command that changed nothing', () => {
    const { history } = setup();
    expect(history.run('Nothing', () => {})).toBe(false);
    expect(history.canUndo).toBe(false);
  });

  it('clears redo when a new command runs', () => {
    const { history } = setup();
    history.run('A', (e) => addEdge(e, P(0, 0), P(100, 0)));
    history.undo();
    expect(history.canRedo).toBe(true);
    history.run('B', (e) => addEdge(e, P(0, 0), P(0, 100)));
    expect(history.canRedo).toBe(false);
  });

  it('reports labels for the next undo and redo', () => {
    const { history } = setup();
    expect(history.undoLabel).toBeNull();
    history.run('Line', (e) => addEdge(e, P(0, 0), P(100, 0)));
    history.run('Erase', (e) => eraseEdges(e, e.edges.values()));
    expect(history.undoLabel).toBe('Erase');
    history.undo();
    expect(history.undoLabel).toBe('Line');
    expect(history.redoLabel).toBe('Erase');
  });

  it('rolls the model back when a command throws', () => {
    const { model, history } = setup();
    history.run('A', (e) => addEdge(e, P(0, 0), P(100, 0)));
    expect(() =>
      history.run('Broken', (e) => {
        addEdge(e, P(0, 0), P(0, 100));
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(model.root.edges.size).toBe(1);
    expect(history.undoLabel).toBe('A');
  });

  it('notifies the model listeners with the change set and calls onChange', () => {
    const { history, notified } = setup();
    let calls = 0;
    history.onChange = () => calls++;
    history.run('A', (e) => addEdge(e, P(0, 0), P(100, 0)));
    history.undo();
    history.redo();
    expect(notified).toHaveLength(3);
    expect(calls).toBe(3);
  });

  it('undoes many steps in order', () => {
    const { model, history } = setup();
    for (let i = 1; i <= 5; i++) history.run(`L${i}`, (e) => addEdge(e, P(0, i * 100), P(500, i * 100)));
    expect(model.root.edges.size).toBe(5);
    for (let i = 4; i >= 0; i--) {
      history.undo();
      expect(model.root.edges.size).toBe(i);
    }
    expect(history.canUndo).toBe(false);
  });
});

describe('History.record', () => {
  it("returns the step's change sets, with the ids of the faces it added", () => {
    const { model, history } = setup();
    const changes = history.record('Rectangle', square)!;
    expect(changes).not.toBeNull();
    const added = changes.flatMap((c) => [...c.added.faces]);
    expect(added).toEqual([...model.root.faces.keys()]);
    expect(added).toHaveLength(1);
    expect(changes.flatMap((c) => [...c.added.edges])).toHaveLength(4);
    expect(history.undoLabel).toBe('Rectangle');
  });

  it('returns null and adds no step when nothing changed', () => {
    const { history } = setup();
    expect(history.record('Nothing', () => {})).toBeNull();
    expect(history.canUndo).toBe(false);
    expect(history.run('Nothing', () => {})).toBe(false);
  });
});

describe('History.beginMerge', () => {
  /**
   * The model as JSON, with lists of entities sorted by id: undo restores every entity exactly
   * but not always in the same order inside its container.
   */
  const state = (model: Model) => JSON.stringify(sortById(snapshotModel(model)));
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
  const box = (history: History, merge = history.beginMerge('Assistant: make a box')) => {
    merge.record('Rectangle', square);
    merge.record('Push/Pull', (e) =>
      transformVertices(e, [...e.vertices.values()], new Matrix4().makeTranslation(0, 0, 10)),
    );
    merge.record('Make Group', (e) => groupIds(e, { edges: [...e.edges.keys()], faces: [...e.faces.keys()] }, 'Box'));
    return merge;
  };

  it('undoes and redoes the merged steps as one, under the merged label', () => {
    const { model, history } = setup();
    const empty = state(model);
    const merge = box(history);
    const merged = merge.commit()!;
    expect(merged.label).toBe('Assistant: make a box');
    expect(history.position).toBe(merged);
    expect(model.root.groups.size).toBe(1);
    const built = state(model);

    expect(history.undoLabel).toBe('Assistant: make a box');
    expect(history.undo()).toBe(true);
    expect(state(model)).toBe(empty);
    expect(history.canUndo).toBe(false);
    expect(history.redoLabel).toBe('Assistant: make a box');
    expect(history.redo()).toBe(true);
    expect(state(model)).toBe(built);
  });

  it('adds nothing when no step was recorded', () => {
    const { history } = setup();
    history.run('Rectangle', square);
    const before = history.position;
    expect(history.beginMerge('Assistant: nothing').commit()).toBeNull();
    expect(history.position).toBe(before);
    expect(history.undoLabel).toBe('Rectangle');
    expect(history.merging).toBe(false);
  });

  it('while open, refuses every other edit, undo and redo', () => {
    const { model, history } = setup();
    history.run('Line', (e) => addEdge(e, P(0, 0), P(0, 2000)));
    history.run('Line', (e) => addEdge(e, P(5000, 0), P(5000, 2000)));
    history.undo(); // something to redo
    const merge = history.beginMerge('Assistant: busy');
    merge.record('Rectangle', square);
    const during = state(model);

    expect(history.merging).toBe(true);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
    expect(history.run('Line', (e) => addEdge(e, P(9000, 0), P(9000, 1)))).toBe(false);
    expect(history.record('Line', (e) => addEdge(e, P(9000, 0), P(9000, 1)))).toBeNull();
    expect(history.replaceLast('Line', (e) => addEdge(e, P(9000, 0), P(9000, 1)))).toBe(false);
    expect(history.undo()).toBe(false);
    expect(history.redo()).toBe(false);
    expect(state(model)).toBe(during);
    expect(() => history.beginMerge('Another')).toThrow();

    merge.commit();
    expect(history.merging).toBe(false);
    expect(history.canUndo).toBe(true);
    expect(merge.record('Late', (e) => addEdge(e, P(9000, 0), P(9000, 1)))).toBeNull();
  });

  it('undoes a merge that changed a group and the top level after the edit context has changed', () => {
    const { model, history } = setup();
    history.run('Rectangle', square);
    history.run('Make Group', (e) => groupIds(e, { edges: [...e.edges.keys()], faces: [...e.faces.keys()] }));
    const group = [...model.root.groups.values()][0]!;
    const before = state(model);

    const merge = history.beginMerge('Assistant: edit inside and out');
    merge.record('Line', (e) => addEdge(e, P(500, 0), P(500, 1000)), [group.id]); // splits the group's face
    merge.record('Line', (e) => addEdge(e, P(3000, 0), P(4000, 0))); // at the top level
    merge.commit();
    expect(group.entities.faces.size).toBe(2);
    expect(model.root.edges.size).toBe(1);

    model.setContext([group.id]);
    history.undo();
    expect(group.entities.faces.size).toBe(1);
    expect(model.root.edges.size).toBe(0);
    expect(state(model)).toBe(before);
  });

  it('abort undoes and drops the steps, leaving the model as it was', () => {
    const { model, history } = setup();
    history.run('Line', (e) => addEdge(e, P(0, 0), P(0, 2000)));
    const before = state(model);
    const position = history.position;
    box(history).abort();
    expect(state(model)).toBe(before);
    expect(history.position).toBe(position);
    expect(history.undoLabel).toBe('Line');
    expect(history.merging).toBe(false);
  });

  it('is closed by clear, after which its handle does nothing', () => {
    const { history } = setup();
    const merge = history.beginMerge('Assistant: interrupted');
    merge.record('Rectangle', square);
    history.clear();
    expect(history.merging).toBe(false);
    expect(merge.commit()).toBeNull();
    expect(history.canUndo).toBe(false);
  });
});
