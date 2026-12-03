import { describe, expect, it } from 'vitest';
import { eraseEdges } from '../src/core/ops/erase';
import { faceArea } from '../src/core/ops/query';
import { restore, snapshot } from '../src/core/serialize';
import { TextTool } from '../src/tools/TextTool';
import { P, World } from './helpers';

function world() {
  const w = new World('top');
  w.units.setUnit('m');
  w.use(new TextTool());
  return w;
}

const note = (w: World) => [...w.model.root.notes.values()][0]!;

describe('Text tool', () => {
  it('labels an edge with its length: a leader to the edge midpoint', () => {
    const w = world();
    w.draw(P(0, 0), P(2000, 0));
    w.click(P(1000, 0)); // the midpoint
    w.click(P(1000, 500));
    expect(note(w).text).toBe(w.units.format(2000));
    expect(note(w).anchor?.kind).toBe('edgeMid');
    expect(note(w).position[1]).toBeCloseTo(500, 0);
    w.history.undo();
    expect(w.model.root.notes.size).toBe(0);
  });

  it('labels a vertex with its coordinates', () => {
    const w = world();
    w.draw(P(0, 0), P(2000, 0));
    w.click(P(2000, 0));
    w.click(P(2000, 500));
    expect(note(w).anchor?.kind).toBe('vertex');
    expect(note(w).text).toBe([2000, 0, 0].map((v) => w.units.format(v)).join(', '));
  });

  it('labels a face with its area in display units squared', () => {
    const w = world();
    w.draw(P(0, 0), P(2000, 0), P(2000, 1000), P(0, 1000), P(0, 0));
    expect(faceArea(w.faces[0]!)).toBeCloseTo(2e6, 3);
    w.click(P(700, 400));
    w.click(P(700, 1500));
    expect(note(w).text).toBe(w.units.formatArea(2e6));
    expect(note(w).text).toContain('²');
    expect(note(w).text).toBe('2.000m²');
  });

  it('a click in empty space places plain text with no leader', () => {
    const w = world();
    w.click(P(500, 500));
    expect(note(w).anchor).toBeUndefined();
    expect(note(w).text).toBe('Text');
  });

  it('is edited with undo, deleted with its anchor, and saved', () => {
    const w = world();
    w.draw(P(0, 0), P(2000, 0));
    w.click(P(2000, 0));
    w.click(P(2000, 500));
    const id = note(w).id;
    w.history.run('Edit Text', (e) => e.updateNote(id, { text: 'door' }));
    expect(note(w).text).toBe('door');
    const s = JSON.parse(JSON.stringify(snapshot(w.model.root)));
    restore(w.model.root, s);
    expect(note(w).text).toBe('door');
    w.history.undo();
    expect(note(w).text).not.toBe('door');
    const edge = [...w.model.root.edges.values()][0]!;
    w.history.run('Erase', (e) => eraseEdges(e, [edge]));
    expect(w.model.root.notes.size).toBe(0);
    w.history.undo();
    expect(w.model.root.notes.size).toBe(1);
  });
});

describe('Text preview colour', () => {
  it('draws the leader in ink while the text is placed', () => {
    const w = world();
    w.draw(P(0, 0), P(2000, 0));
    w.click(P(1000, 0));
    w.hoverAt(P(1000, 500));
    expect([w.overlay.band !== null, w.overlay.bandRole]).toEqual([true, 'ink']);
  });
});
