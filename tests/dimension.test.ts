import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { dimensionLabel } from '../src/core/Annotation';
import { eraseEdges } from '../src/core/ops/erase';
import { restore, snapshot } from '../src/core/serialize';
import { DimensionTool } from '../src/tools/DimensionTool';
import { UnitSettings } from '../src/units/UnitSettings';
import { P, World } from './helpers';

function setup() {
  const w = new World('top');
  w.draw(P(0, 0), P(2000, 0));
  const [a, b] = [...w.model.root.vertices.values()];
  w.history.run('Dimension', (e) => {
    e.addDimension({ kind: 'vertex', id: a!.id }, { kind: 'vertex', id: b!.id }, [0, 500, 0]);
  });
  const dim = [...w.model.root.dimensions.values()][0]!;
  return { w, a: a!, b: b!, dim };
}

describe('dimensions', () => {
  it('follows a moved vertex', () => {
    const { w, b, dim } = setup();
    const units = new UnitSettings();
    units.setUnit('m');
    expect(dimensionLabel(w.model.root, dim, (mm) => units.format(mm))).toBe(units.format(2000));
    w.history.run('Move', (e) => e.moveVertex(e.vertices.get(b.id)!, P(3000, 0)));
    expect(dimensionLabel(w.model.root, w.model.root.dimensions.get(dim.id)!, (mm) => units.format(mm))).toBe(
      units.format(3000),
    );
  });

  it('reformats when the display unit changes', () => {
    const { w, dim } = setup();
    const units = new UnitSettings();
    units.setUnit('mm');
    const mm = dimensionLabel(w.model.root, dim, (v) => units.format(v));
    units.setUnit('m');
    const m = dimensionLabel(w.model.root, dim, (v) => units.format(v));
    expect(mm).not.toBe(m);
  });

  it('custom text replaces the value, and an empty text returns to it', () => {
    const { w, dim } = setup();
    w.history.run('Edit Dimension', (e) => e.updateDimension(dim.id, { text: 'about 2 m' }));
    const fmt = (v: number) => String(v);
    expect(dimensionLabel(w.model.root, w.model.root.dimensions.get(dim.id)!, fmt)).toBe('about 2 m');
    w.history.run('Edit Dimension', (e) => e.updateDimension(dim.id, { text: '' }));
    expect(dimensionLabel(w.model.root, w.model.root.dimensions.get(dim.id)!, fmt)).toBe('2000');
    w.history.undo();
    expect(w.model.root.dimensions.get(dim.id)!.text).toBe('about 2 m');
  });

  it('is deleted with its anchored edge, and restored by undo', () => {
    const { w, dim } = setup();
    const edge = [...w.model.root.edges.values()][0]!;
    w.history.run('Erase', (e) => eraseEdges(e, [edge]));
    expect(w.model.root.dimensions.size).toBe(0);
    w.history.undo();
    expect(w.model.root.dimensions.get(dim.id)?.offset).toEqual([0, 500, 0]);
    w.history.redo();
    expect(w.model.root.dimensions.size).toBe(0);
  });

  it('round-trips through a snapshot', () => {
    const { w } = setup();
    const s = JSON.parse(JSON.stringify(snapshot(w.model.root)));
    restore(w.model.root, s);
    expect(snapshot(w.model.root).dimensions).toEqual(s.dimensions);
  });
});

describe('Dimension tool', () => {
  it('two clicks on endpoints and a third for the offset: attached, one undo step', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(2000, 0));
    w.use(new DimensionTool());
    w.click(P(0, 0));
    w.click(P(2000, 0));
    w.hoverAt(P(1000, 600));
    w.click(P(1000, 600));
    const [d] = [...w.model.root.dimensions.values()];
    expect(d?.a.kind).toBe('vertex');
    expect(d?.b.kind).toBe('vertex');
    expect(d!.offset[1]).toBeCloseTo(600, 0);
    expect(Math.abs(d!.offset[0])).toBeLessThan(1e-6);
    w.history.undo();
    expect(w.model.root.dimensions.size).toBe(0);
  });

  it('one click on an edge dimensions it', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(2000, 0));
    w.use(new DimensionTool());
    w.click(new Vector3(600, 0, 0));
    w.click(P(600, 400));
    expect(w.model.root.dimensions.size).toBe(1);
  });

  it('a typed distance sets the offset', () => {
    const w = new World('top');
    w.units.setUnit('m');
    w.draw(P(0, 0), P(2000, 0));
    const tool = new DimensionTool();
    w.use(tool);
    w.click(P(0, 0));
    w.click(P(2000, 0));
    w.hoverAt(P(1000, 300));
    expect(tool.onVcbInput('0.8')).toBe(true);
    expect(Math.hypot(...[...w.model.root.dimensions.values()][0]!.offset)).toBeCloseTo(800, 3);
  });
});
