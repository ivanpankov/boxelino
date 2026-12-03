import { describe, expect, it } from 'vitest';
import { MoveTool } from '../src/tools/MoveTool';
import { RectangleTool } from '../src/tools/RectangleTool';
import { P, World } from './helpers';

function rectangle(): World {
  const w = new World();
  w.use(new RectangleTool());
  w.click(P(0, 0));
  w.click(P(1000, 800));
  return w;
}

/** What the renderer is told changed: it redraws only the edges and faces a change set names. */
function watch(w: World) {
  const seen = { vertices: new Set<number>(), edges: new Set<number>(), faces: new Set<number>() };
  w.model.onChange((c) => {
    for (const kind of ['vertices', 'edges', 'faces'] as const)
      for (const id of [...c.added[kind], ...c.modified[kind]]) seen[kind].add(id);
  });
  return seen;
}

describe('Undo and redo of a move', () => {
  for (const [name, from, to] of [
    ['a corner', P(1000, 800), P(1400, 1200)],
    ['an edge', P(1000, 400), P(1400, 400)],
  ] as const) {
    it(`restores ${name} in one step and tells the renderer what moved`, () => {
      const w = rectangle();
      const original = w.faces[0]!.outer.map((v) => v.position.clone());
      w.use(new MoveTool());
      w.click(from);
      w.click(to);
      expect(w.history.undoLabel).toBe('Move');
      const moved = w.faces[0]!.outer.map((v) => v.position.clone());
      expect(moved).not.toEqual(original);

      const seen = watch(w);
      w.history.undo();
      expect(w.history.undoLabel).toBe('Rectangle');
      expect(w.faces[0]!.outer.map((v) => v.position)).toEqual(original);
      // Every edge and the face at a restored vertex is reported, or the old shape stays drawn.
      const restored = w.faces[0]!.outer.filter((v, i) => !v.position.equals(moved[i]!));
      for (const v of restored) {
        expect(seen.vertices.has(v.id)).toBe(true);
        for (const edge of v.edges) expect(seen.edges.has(edge.id)).toBe(true);
      }
      expect(seen.faces.has(w.faces[0]!.id)).toBe(true);

      const again = watch(w);
      w.history.redo();
      expect(w.faces[0]!.outer.map((v) => v.position)).toEqual(moved);
      for (const v of restored) for (const edge of v.edges) expect(again.edges.has(edge.id)).toBe(true);
    });
  }
});
