import { describe, expect, it } from 'vitest';
import { addPolyline } from '../src/core/ops/addPolyline';
import { SweepTool } from '../src/tools/SweepTool';
import { P, World } from './helpers';

describe('Sweep tool', () => {
  it('sweeps the selected path with the clicked profile in one undo step', () => {
    const w = new World('iso');
    w.draw(P(0, 0), P(2000, 0), P(2000, 0, 2000));
    const path = w.edges.map((e) => e.id);
    w.history.run('Profile', (e) => {
      addPolyline(e, [P(0, -100, -100), P(0, 100, -100), P(0, 100, 100), P(0, -100, 100)], { closed: true });
    });
    w.use(new SweepTool());
    w.selection.set(path, []);
    const profile = w.faces[0]!;
    const c = profile.outer.reduce((s, v) => s.add(v.position), P(0, 0)).multiplyScalar(0.25);
    w.click(c.clone().add(P(0, 20, 20)));
    expect(w.faces.length).toBe(4 * 2 + 2);
    expect(w.faces.some((f) => f.id === profile.id)).toBe(false);
    expect(w.history.undoLabel).toBe('Sweep');
    w.history.undo();
    expect(w.faces).toHaveLength(1);
  });

  it('highlights the face under the pointer', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.use(new SweepTool());
    w.hoverAt(P(500, 500));
    expect([...w.hover.faces]).toEqual([w.faces[0]!.id]);
    w.hoverAt(P(1500, 500));
    expect(w.hover.size).toBe(0);
  });

  it('does nothing without a selected path', () => {
    const w = new World('iso');
    w.history.run('Profile', (e) => {
      addPolyline(e, [P(0, -100, -100), P(0, 100, -100), P(0, 100, 100), P(0, -100, 100)], { closed: true });
    });
    w.use(new SweepTool());
    w.click(P(0, 20, 20));
    expect(w.faces).toHaveLength(1);
  });
});
