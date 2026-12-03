import { beforeEach, describe, expect, it } from 'vitest';
import { OffsetTool } from '../src/tools/OffsetTool';
import { P, World } from './helpers';

let w: World;
let tool: OffsetTool;

beforeEach(() => {
  w = new World('top');
  w.units.setUnit('m');
  tool = new OffsetTool();
  w.use(tool);
  w.draw(P(0, 0), P(4000, 0), P(4000, 4000), P(0, 4000), P(0, 0));
});

const faceCount = () => w.model.root.faces.size;

describe('Offset tool', () => {
  it('click a face, move inward, click: island and ring in one undo step', () => {
    w.click(P(3000, 2000)); // inside, 1 m from the right edge
    w.hoverAt(P(3000, 2000));
    expect(tool.vcbValue()).toBe(w.units.format(1000));
    w.click(P(3000, 2000));
    expect(faceCount()).toBe(3 - 1); // original ring + island
    expect(w.model.root.edges.size).toBe(8);
    w.history.undo();
    expect(faceCount()).toBe(1);
    expect(w.model.root.edges.size).toBe(4);
  });

  it('typed distance applies on the side of the pointer', () => {
    w.click(P(3000, 2000));
    w.hoverAt(P(3500, 2000));
    expect(tool.onVcbInput('0.5')).toBe(true);
    const xs = [...w.model.root.vertices.values()].map((v) => v.position.x);
    expect(Math.max(...xs.filter((x) => x < 4000))).toBeCloseTo(3500, 3);
  });

  it('typing a new distance right after the commit replaces it', () => {
    w.click(P(3000, 2000));
    w.hoverAt(P(3000, 2000));
    w.click(P(3000, 2000));
    const edges = w.model.root.edges.size;
    expect(tool.onVcbInput('0.25')).toBe(true);
    expect(w.model.root.edges.size).toBe(edges);
    const xs = [...w.model.root.vertices.values()].map((v) => v.position.x);
    expect(Math.max(...xs.filter((x) => x < 4000))).toBeCloseTo(3750, 3);
    w.history.undo();
    expect(w.model.root.edges.size).toBe(4); // one step, not two
  });

  it('double click repeats the last distance', () => {
    w.click(P(3000, 2000));
    w.hoverAt(P(3000, 2000));
    w.click(P(3000, 2000));
    // The island is now a face of its own: double-click inside it.
    const before = w.model.root.edges.size;
    w.send('down', P(2000, 2000));
    w.send('up', P(2000, 2000), { pressed: false });
    w.send('doubleClick', P(2000, 2000));
    expect(w.model.root.edges.size).toBeGreaterThan(before);
  });
});

describe('Offset preview colour', () => {
  it('draws the offset loop in ink', () => {
    w.click(P(3000, 2000));
    w.hoverAt(P(3500, 2000));
    expect([w.overlay.segments!.length > 0, w.overlay.segmentsRole]).toEqual([true, 'ink']);
  });
});
