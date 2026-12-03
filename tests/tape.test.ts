import { beforeEach, describe, expect, it } from 'vitest';
import { Matrix4, Vector3 } from 'three';
import { makeComponent, placeInstance } from '../src/core/ops/component';
import { makeGroup } from '../src/core/ops/group';
import { TapeTool } from '../src/tools/TapeTool';
import { P, World } from './helpers';

let w: World;
let tool: TapeTool;

beforeEach(() => {
  w = new World('top');
  w.units.setUnit('m');
  tool = new TapeTool();
  w.use(tool);
});

describe('Tape Measure', () => {
  it('measures between two points in the display unit', () => {
    w.draw(P(0, 0), P(2000, 0));
    w.click(P(0, 0));
    w.hoverAt(P(2000, 0));
    expect(tool.vcbValue()).toBe(w.units.format(2000));
    w.click(P(2000, 0));
    expect(tool.vcbValue()).toBe(w.units.format(2000)); // the finished measurement stays shown
  });

  it('leaves a guide point at the end when starting on a point', () => {
    w.draw(P(0, 0), P(2000, 0));
    w.click(P(0, 0));
    w.click(P(1500, 800));
    const guides = [...w.model.root.guides.values()];
    expect(guides).toHaveLength(1);
    expect(guides[0]!.kind).toBe('point');
    w.history.undo();
    expect(w.model.root.guides.size).toBe(0);
  });

  it('starting on an edge makes a parallel guide, and typed 0.5 sets its distance', () => {
    w.draw(P(0, 0), P(2000, 0));
    w.click(P(600, 0));
    w.hoverAt(P(700, 300));
    tool.onVcbInput('0.5');
    const [g] = [...w.model.root.guides.values()];
    expect(g?.kind).toBe('line');
    if (g?.kind !== 'line') return;
    expect(Math.abs(g.dir.x)).toBeCloseTo(1, 6);
    expect(g.origin.y).toBeCloseTo(500, 3);
  });

  it('Ctrl turns guide creation off', () => {
    w.draw(P(0, 0), P(2000, 0));
    tool.onAction({ type: 'toggleCopy' });
    w.click(P(0, 0));
    w.click(P(1500, 800));
    expect(w.model.root.guides.size).toBe(0);
  });

  it('resizes the model after a measurement: a 2 m edge typed as 3 m, one undo step', () => {
    w.draw(P(0, 0), P(2000, 0));
    tool.onAction({ type: 'toggleCopy' });
    w.click(P(0, 0));
    w.click(P(2000, 0));
    expect(tool.onVcbInput('3')).toBe(true);
    expect(w.confirmations).toEqual(['Resize the model?']);
    const xs = () => [...w.model.root.vertices.values()].map((v) => v.position.x).sort((a, b) => a - b);
    expect(xs()[1]).toBeCloseTo(3000, 3);
    w.history.undo();
    expect(xs()[1]).toBeCloseTo(2000, 3);
  });

  it('does not resize when the question is declined', () => {
    w.draw(P(0, 0), P(2000, 0));
    tool.onAction({ type: 'toggleCopy' });
    w.autoConfirm = false;
    w.click(P(0, 0));
    w.click(P(2000, 0));
    tool.onVcbInput('3');
    expect([...w.model.root.vertices.values()].some((v) => v.position.x > 2500)).toBe(false);
  });

  it('resizes groups, components, dimensions and notes with the loose geometry', () => {
    w.draw(P(0, 0), P(2000, 0)); // the edge that is measured
    w.draw(P(3000, 0), P(3500, 0), P(3500, 500), P(3000, 500), P(3000, 0));
    w.draw(P(0, 3000), P(500, 3000), P(500, 3500), P(0, 3500), P(0, 3000));
    let groupId = 0;
    let definition = 0;
    let first = 0;
    let second = 0;
    w.history.run('Setup', (e) => {
      const inside = (x0: number, y0: number) => (v: { position: Vector3 }) =>
        v.position.x >= x0 && v.position.x <= x0 + 500 && v.position.y >= y0 && v.position.y <= y0 + 500;
      const pick = (x0: number, y0: number) => {
        const test = inside(x0, y0);
        return {
          edges: [...e.edges.values()].filter((edge) => test(edge.start) && test(edge.end)),
          faces: [...e.faces.values()].filter((f) => f.outer.every(test)),
        };
      };
      const g = pick(3000, 0);
      groupId = makeGroup(e, g.edges, g.faces, 'Group')!.id;
      const c = pick(0, 3000);
      const instance = makeComponent(e, c.edges, c.faces, 'Component')!;
      first = instance.id;
      definition = instance.definition;
      second = placeInstance(e, definition, new Matrix4().makeTranslation(1000, 0, 0).multiply(instance.transform))!.id;
      e.addDimension(
        { kind: 'point', position: [0, -500, 0] },
        { kind: 'point', position: [2000, -500, 0] },
        [0, -200, 0],
      );
      e.addNote(undefined, [1000, 1000, 0], 'Note');
    });
    const definitionBefore = JSON.stringify(
      [...w.model.registry.definitions.get(definition)!.entities.vertices.values()].map((v) => v.position.toArray()),
    );
    const origin = (m: Matrix4) => new Vector3().setFromMatrixPosition(m);
    const scaleOf = (m: Matrix4) => new Vector3().setFromMatrixScale(m);

    tool.onAction({ type: 'toggleCopy' });
    w.click(P(0, 0));
    w.click(P(2000, 0));
    expect(tool.onVcbInput('4')).toBe(true); // factor 2

    const root = w.model.root;
    const group = root.groups.get(groupId)!;
    const groupCorner = new Vector3(3000, 0, 0); // a corner of the grouped square, in world space before
    const groupVertex = [...group.entities.vertices.values()].map((v) =>
      v.position.clone().applyMatrix4(group.transform),
    );
    expect(groupVertex.some((p) => p.distanceTo(groupCorner.clone().multiplyScalar(2)) < 1e-6)).toBe(true);
    expect(scaleOf(group.transform).x).toBeCloseTo(2, 9);
    for (const id of [first, second]) expect(scaleOf(root.instances.get(id)!.transform).x).toBeCloseTo(2, 9);
    expect(
      origin(root.instances.get(second)!.transform).x - origin(root.instances.get(first)!.transform).x,
    ).toBeCloseTo(2000, 6);
    const definitionAfter = JSON.stringify(
      [...w.model.registry.definitions.get(definition)!.entities.vertices.values()].map((v) => v.position.toArray()),
    );
    expect(definitionAfter).toBe(definitionBefore); // the shared component is not edited
    const [dimension] = [...root.dimensions.values()];
    expect(dimension!.b).toEqual({ kind: 'point', position: [4000, -1000, 0] });
    expect(dimension!.offset).toEqual([0, -400, 0]);
    expect([...root.notes.values()][0]!.position).toEqual([2000, 2000, 0]);

    w.history.undo(); // one step restores everything
    expect(scaleOf(root.groups.get(groupId)!.transform).x).toBeCloseTo(1, 9);
    expect([...root.notes.values()][0]!.position).toEqual([1000, 1000, 0]);
  });
});

describe('Tape Measure preview colour', () => {
  it('draws the tape in the guide colour', () => {
    w.draw(P(0, 0), P(2000, 0));
    w.click(P(0, 0));
    w.hoverAt(P(1500, 800));
    expect([w.overlay.band !== null, w.overlay.bandRole]).toEqual([true, 'guide']);
  });
});
