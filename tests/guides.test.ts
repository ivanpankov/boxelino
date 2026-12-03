import { describe, expect, it } from 'vitest';
import { restore, snapshot } from '../src/core/serialize';
import { P, World } from './helpers';

const ALL = { vertices: true, edges: true, faces: true, guides: true };

function infer(w: World, at: { x: number; y: number }, start: ReturnType<typeof P> | null = null) {
  const pick = w.picker.pick(at.x, at.y, 6, ALL);
  return w.inference.infer(pick, at.x, at.y, { start }, { radius: 6, lockHeld: false, time: w.now })!;
}

describe('guides in the model', () => {
  it('adds, undoes and redoes a guide line and a guide point', () => {
    const w = new World('top');
    w.history.run('Guide', (e) => {
      e.addGuideLine(P(0, 500), P(1, 0));
      e.addGuidePoint(P(300, 300), P(0, 0));
    });
    expect(w.model.root.guides.size).toBe(2);
    w.history.undo();
    expect(w.model.root.guides.size).toBe(0);
    w.history.redo();
    expect([...w.model.root.guides.values()].map((g) => g.kind)).toEqual(['line', 'point']);
  });

  it('restores a deleted guide on undo', () => {
    const w = new World('top');
    const id = w.model.root.addGuideLine(P(0, 0), P(0, 1)).id;
    w.model.root.takeChanges();
    w.history.run('Erase Guide', (e) => e.removeGuide(id));
    expect(w.model.root.guides.has(id)).toBe(false);
    w.history.undo();
    expect(w.model.root.guides.get(id)?.kind).toBe('line');
  });

  it('round-trips through a snapshot', () => {
    const w = new World('top');
    w.model.root.addGuideLine(P(1, 2, 3), P(0, 0, 2));
    w.model.root.addGuidePoint(P(5, 5), P(0, 0));
    const s = JSON.parse(JSON.stringify(snapshot(w.model.root)));
    restore(w.model.root, s);
    expect(w.model.root.guides.size).toBe(2);
    expect(snapshot(w.model.root).guides).toEqual(s.guides);
  });
});

describe('guides and inference', () => {
  it('snaps to a guide line', () => {
    const w = new World('top');
    w.model.root.addGuideLine(P(0, 500), P(1, 0));
    const c = w.px(P(700, 500));
    const r = infer(w, { x: c.x, y: c.y + 3 });
    expect(r.kind).toBe('guide');
    expect(r.tooltip).toBe('On Guide');
    expect(r.point.y).toBeCloseTo(500, 3);
    expect(r.line).toBeDefined(); // a line constraint, so Shift can lock it
  });

  it('snaps to a guide point', () => {
    const w = new World('top');
    w.model.root.addGuidePoint(P(300, 300));
    const c = w.px(P(300, 300));
    const r = infer(w, { x: c.x + 2, y: c.y + 2 });
    expect(r.kind).toBe('guidePoint');
    expect(r.point.distanceTo(P(300, 300))).toBeLessThan(1e-6);
  });

  it('snaps to the crossing of two guides', () => {
    const w = new World('top');
    w.model.root.addGuideLine(P(0, 400), P(1, 0));
    w.model.root.addGuideLine(P(600, 0), P(0, 1));
    const c = w.px(P(600, 400));
    const r = infer(w, { x: c.x + 3, y: c.y - 2 });
    expect(r.kind).toBe('intersection');
    expect(r.point.distanceTo(P(600, 400))).toBeLessThan(0.1);
  });

  it('snaps to where a guide meets an edge', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0));
    w.model.root.addGuideLine(P(250, -500), P(0, 1));
    const c = w.px(P(250, 0));
    const r = infer(w, { x: c.x + 2, y: c.y + 2 });
    expect(r.kind).toBe('intersection');
    expect(r.point.distanceTo(P(250, 0))).toBeLessThan(0.1);
  });

  it('picks a guide only when nothing else is under the cursor, and not when guides are hidden', () => {
    const w = new World('top');
    const g = w.model.root.addGuideLine(P(0, 500), P(1, 0));
    const c = w.px(P(400, 500));
    expect(w.picker.pick(c.x, c.y, 6, ALL).guide?.id).toBe(g.id);
    expect(w.picker.pick(c.x, c.y, 6, { ...ALL, guides: false }).kind).toBe('none');
    w.renderer.setShowGuides(false);
    expect(w.picker.pick(c.x, c.y, 6, ALL).kind).toBe('none');
  });
});
