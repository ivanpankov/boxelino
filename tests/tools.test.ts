import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { deselect } from '../src/app/deselect';
import { addPolyline } from '../src/core/ops/addPolyline';
import { Keymap, commandsFor } from '../src/input/Keymap';
import { TOUCH_TOGGLES, controlsFor } from '../src/input/touchToggles';
import { createTools } from '../src/tools/catalog';
import { PolygonTool } from '../src/tools/PolygonTool';
import { EraserTool } from '../src/tools/EraserTool';
import { NO_SNAP_HINT } from '../src/tools/hints';
import { LineTool } from '../src/tools/LineTool';
import { MoveTool } from '../src/tools/MoveTool';
import { RotateTool } from '../src/tools/RotateTool';
import { ScaleTool } from '../src/tools/ScaleTool';
import { SelectTool } from '../src/tools/SelectTool';
import { CTRL, P, SHIFT, World } from './helpers';
import type { BufferAttribute, BufferGeometry } from 'three';
import { DimensionTool } from '../src/tools/DimensionTool';
import { ProtractorTool } from '../src/tools/ProtractorTool';
import { EDGE_COLOR_INDEX, EDGE_PALETTE } from '../src/render/edgePalette';
import { DARK, LIGHT } from '../src/render/theme';
import { EDGE_DWELL_MS } from '../src/render/InferenceEngine';

describe('LineTool', () => {
  function lineWorld(view: 'top' | 'iso' = 'top') {
    const w = new World(view);
    w.use(new LineTool());
    return w;
  }

  it('four clicks and a click back on the start make exactly one face (acceptance)', () => {
    const w = lineWorld();
    for (const p of [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0)]) w.click(p);
    expect(w.edges).toHaveLength(4);
    expect(w.faces).toHaveLength(1);
    expect(w.faces[0]!.normal.z).toBeCloseTo(1, 9);
  });

  it('a diagonal across the face leaves two faces (acceptance)', () => {
    const w = lineWorld();
    for (const p of [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0)]) w.click(p);
    w.click(P(0, 0));
    w.click(P(1000, 1000));
    expect(w.faces).toHaveLength(2);
  });

  it('ends the chain when it returns to the start, so the next click starts a new line', () => {
    const w = lineWorld();
    for (const p of [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 0)]) w.click(p);
    expect(w.tool!.statusText()).toMatch(/Click the start point/);
    w.click(P(3000, 3000));
    expect(w.tool!.statusText()).toMatch(/next point/);
    expect(w.edges).toHaveLength(3);
  });

  it('continues the chain from the last point and shows a rubber band', () => {
    const w = lineWorld();
    w.click(P(0, 0));
    w.hoverAt(P(2000, 0));
    expect(w.overlay.band).not.toBeNull();
    expect(w.overlay.band![0].distanceTo(P(0, 0))).toBeLessThan(1e-6);
    expect(w.overlay.band![1].x).toBeCloseTo(2000, 0);
    w.click(P(2000, 0));
    w.hoverAt(P(2000, 1500));
    expect(w.overlay.band![0].x).toBeCloseTo(2000, 0); // now starts at the second point
    w.click(P(2000, 1500));
    expect(w.edges).toHaveLength(2);
  });

  it('draws one segment with press-drag-release and keeps going', () => {
    const w = lineWorld();
    w.drag([P(0, 0), P(500, 0), P(1500, 0)]);
    expect(w.edges).toHaveLength(1);
    expect(w.tool!.statusText()).toMatch(/next point/);
    w.click(P(1500, 1000));
    expect(w.edges).toHaveLength(2);
  });

  it('a plain press and release only sets the start point', () => {
    const w = lineWorld();
    w.click(P(0, 0));
    expect(w.edges).toHaveLength(0);
    expect(w.tool!.statusText()).toMatch(/next point/);
  });

  it('Esc ends the chain and clears the rubber band', () => {
    const w = lineWorld();
    w.click(P(0, 0));
    w.hoverAt(P(500, 500));
    w.tool!.cancel();
    expect(w.overlay.band).toBeNull();
    expect(w.tool!.statusText()).toMatch(/Click the start point/);
    w.click(P(2000, 2000)); // starts fresh: no edge from the old start
    expect(w.edges).toHaveLength(0);
  });

  it('a double click on the last point ends the chain', () => {
    const w = lineWorld();
    w.click(P(0, 0));
    w.click(P(1000, 0));
    w.click(P(1000, 0), { clickCount: 2 });
    expect(w.tool!.statusText()).toMatch(/Click the start point/);
    expect(w.edges).toHaveLength(1);
  });

  it('a fast second click on the point that closed a loop starts a new line instead', () => {
    const w = lineWorld();
    for (const p of [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 0)]) w.click(p);
    expect(w.faces).toHaveLength(1);
    w.click(P(0, 0), { clickCount: 2 }); // mouse-down lands within the double-click time
    expect(w.tool!.statusText()).toMatch(/next point/);
    w.click(P(0, 1000));
    expect(w.edges).toHaveLength(4); // the new line from (0,0) to (0,1000)
  });

  it('snaps to existing endpoints, so lines join exactly', () => {
    const w = lineWorld();
    w.click(P(0, 0));
    w.click(P(1000, 0));
    w.send('move', P(1000, 0));
    w.tool!.cancel();
    const c = w.px(P(1000, 0));
    w.click({ x: c.x + 3, y: c.y + 2 }); // near, not exact
    w.click(P(1000, 1000));
    expect(w.model.root.vertices.size).toBe(3);
  });

  it('draws in 3D by snapping to vertices: a diagonal across a wall splits it', () => {
    const w = lineWorld('iso');
    const s = 1000;
    const loop = (z: number) => w.draw(P(0, 0, z), P(s, 0, z), P(s, s, z), P(0, s, z), P(0, 0, z));
    loop(0);
    for (const [x, y] of [
      [0, 0],
      [s, 0],
      [s, s],
      [0, s],
    ] as const)
      w.draw(P(x, y, 0), P(x, y, s));
    loop(s);
    expect(w.faces).toHaveLength(6);
    // The wall on y = 0 faces the camera; click two of its opposite corners.
    w.click(P(0, 0, 0));
    w.click(P(s, 0, s));
    expect(w.faces).toHaveLength(7);
    expect(w.model.root.vertices.size).toBe(8); // snapped: no new vertices
  });

  it('records one undo step per segment', () => {
    const w = lineWorld();
    for (const p of [P(0, 0), P(1000, 0), P(1000, 1000)]) w.click(p);
    expect(w.edges).toHaveLength(2);
    w.history.undo();
    expect(w.edges).toHaveLength(1);
    w.history.undo();
    expect(w.edges).toHaveLength(0);
  });

  it('ignores a click that has no drawing point', () => {
    const w = new World('front');
    w.use(new LineTool());
    w.click({ x: 450, y: 5 }); // sky: no ground hit
    expect(w.tool!.statusText()).toMatch(/Click the start point/);
  });
});

describe('SelectTool', () => {
  function selectWorld() {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.draw(P(2000, 0), P(3000, 0), P(3000, 1000), P(2000, 1000), P(2000, 0));
    w.use(new SelectTool());
    return w;
  }

  it('selects a face by clicking it and an edge by clicking it', () => {
    const w = selectWorld();
    w.click(P(500, 500));
    expect([...w.selection.faces]).toHaveLength(1);
    expect(w.selection.edges.size).toBe(0);
    w.click(P(500, 0));
    expect(w.selection.faces.size).toBe(0);
    expect(w.selection.edges.size).toBe(1);
  });

  it('clicking empty space deselects', () => {
    const w = selectWorld();
    w.click(P(500, 500));
    w.click(P(1500, 500));
    expect(w.selection.size).toBe(0);
  });

  it('Ctrl adds, Shift toggles and Ctrl+Shift subtracts', () => {
    const w = selectWorld();
    w.click(P(500, 500));
    w.click(P(2500, 500), { modifiers: CTRL });
    expect(w.selection.faces.size).toBe(2);
    w.click(P(500, 500), { modifiers: SHIFT });
    expect(w.selection.faces.size).toBe(1);
    w.click(P(500, 500), { modifiers: SHIFT });
    expect(w.selection.faces.size).toBe(2);
    w.click(P(2500, 500), { modifiers: { selectSubtract: true } });
    expect(w.selection.faces.size).toBe(1);
  });

  it('a plain click on empty space with Ctrl held keeps the selection', () => {
    const w = selectWorld();
    w.click(P(500, 500));
    w.click(P(1500, 500), { modifiers: CTRL });
    expect(w.selection.faces.size).toBe(1);
  });

  it('double-clicking a face selects the face and its edges', () => {
    const w = selectWorld();
    w.click(P(500, 500), { clickCount: 2 });
    expect(w.selection.faces.size).toBe(1);
    expect(w.selection.edges.size).toBe(4);
  });

  it('double-clicking an edge selects the edge and its faces', () => {
    const w = selectWorld();
    w.click(P(500, 0), { clickCount: 2 });
    expect(w.selection.edges.size).toBe(1);
    expect(w.selection.faces.size).toBe(1);
  });

  it('triple-clicking selects everything connected, and only that', () => {
    const w = selectWorld();
    w.click(P(500, 500), { clickCount: 3 });
    expect(w.selection.edges.size).toBe(4);
    expect(w.selection.faces.size).toBe(1);
  });

  it('a window drag selects what is fully inside; a crossing drag selects what it touches', () => {
    const w = selectWorld();
    const tl = w.px(P(-200, 1200));
    const br = w.px(P(1200, -200));
    w.drag([tl, { x: (tl.x + br.x) / 2, y: (tl.y + br.y) / 2 }, br]); // left → right
    expect(w.selection.faces.size).toBe(1);
    expect(w.selection.edges.size).toBe(4);
    expect(w.overlay.marquee).toBeNull();

    w.selection.clear();
    const a = w.px(P(500, 500));
    const b = w.px(P(2500, 700));
    w.drag([b, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, a]); // right → left
    expect(w.selection.faces.size).toBe(2);
  });

  it('shows a solid marquee for a window and a dashed one for a crossing while dragging', () => {
    const w = selectWorld();
    const a = w.px(P(0, 0));
    const b = w.px(P(1000, 1000));
    w.send('down', a);
    w.send('move', b, { pressed: true, dragged: true });
    expect(w.overlay.marquee!.crossing).toBe(b.x < a.x);
    w.send('move', { x: a.x - 50, y: b.y }, { pressed: true, dragged: true });
    expect(w.overlay.marquee!.crossing).toBe(true);
  });

  it('Esc deselects, but first cancels a drag in progress', () => {
    const w = selectWorld();
    w.click(P(500, 500));
    const a = w.px(P(-100, -100));
    w.send('down', a);
    w.send('move', { x: a.x + 100, y: a.y - 100 }, { pressed: true, dragged: true });
    w.tool!.cancel();
    expect(w.overlay.marquee).toBeNull();
    expect(w.selection.faces.size).toBe(1); // selection kept
    w.tool!.cancel();
    expect(w.selection.size).toBe(0);
  });

  it('highlights what is under the pointer', () => {
    const w = selectWorld();
    w.hoverAt(P(500, 0));
    expect(w.hover.edges.size).toBe(1);
    expect(w.hover.faces.size).toBe(0);
    // A face is not pre-highlighted, and resting on one clears the edge hover.
    w.hoverAt(P(500, 500));
    expect(w.hover.size).toBe(0);
    w.hoverAt(P(1500, 500));
    expect(w.hover.size).toBe(0);
  });

  it('clicking one segment of a curve selects every edge of it', () => {
    const w = selectWorld();
    w.history.run('Hexagon', (e) =>
      addPolyline(e, [P(1250, 1900), P(1750, 1900), P(2000, 2300), P(1750, 2700), P(1250, 2700), P(1000, 2300)], {
        closed: true,
        curve: { kind: 'polygon', center: P(1500, 2300), normal: new Vector3(0, 0, 1), radius: 500 },
      }),
    );
    w.click(P(1500, 1900));
    expect(w.selection.edges.size).toBe(6);
  });

  it('drops selected ids when their geometry is erased or undone', () => {
    const w = selectWorld();
    w.click(P(500, 500), { clickCount: 3 });
    expect(w.selection.size).toBe(5);
    w.history.run('Erase', (e) => {
      for (const f of [...e.faces.values()]) e.removeFace(f);
    });
    expect(w.selection.faces.size).toBe(0);
    expect(w.selection.edges.size).toBe(4);
  });
});

describe('EraserTool', () => {
  function eraserWorld() {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.use(new EraserTool());
    return w;
  }

  it('erases a clicked edge together with its face', () => {
    const w = eraserWorld();
    w.click(P(500, 0));
    expect(w.edges).toHaveLength(3);
    expect(w.faces).toHaveLength(0);
  });

  it('merges two coplanar faces when the edge between them is erased', () => {
    const w = eraserWorld();
    w.draw(P(0, 0), P(1000, 1000));
    expect(w.faces).toHaveLength(2);
    w.click(P(500, 500));
    expect(w.faces).toHaveLength(1);
    expect(w.edges).toHaveLength(4);
  });

  it('erases every edge a drag crosses, as one undo step', () => {
    const w = eraserWorld();
    // Drag from outside the square, across the bottom edge and the top edge.
    w.drag([P(500, -300), P(500, 500), P(500, 1300)]);
    expect(w.edges).toHaveLength(2);
    w.history.undo();
    expect(w.edges).toHaveLength(4);
    expect(w.faces).toHaveLength(1);
  });

  it('marks edges in the erase colour while hovering, and clears on leaving', () => {
    const w = eraserWorld();
    w.hoverAt(P(500, 0));
    expect(w.hover.edges.size).toBe(1);
    expect(w.hover.style).toBe('erase');
    w.hoverAt(P(500, 500));
    expect(w.hover.size).toBe(0);
  });

  it('does not erase faces, only edges', () => {
    const w = eraserWorld();
    w.click(P(500, 500));
    expect(w.faces).toHaveLength(1);
    expect(w.edges).toHaveLength(4);
  });

  it('erasing one segment of a curve erases the whole thing', () => {
    const w = eraserWorld();
    w.history.run('Hexagon', (e) =>
      addPolyline(e, [P(2000, 400), P(2500, 400), P(2750, 800), P(2500, 1200), P(2000, 1200), P(1750, 800)], {
        closed: true,
        curve: { kind: 'polygon', center: P(2250, 800), normal: new Vector3(0, 0, 1), radius: 500 },
      }),
    );
    expect(w.edges).toHaveLength(10); // 4 square + 6 hexagon
    w.click(P(2250, 400));
    expect(w.edges).toHaveLength(4);
  });

  it('Shift hides the edge, which keeps its face but stops it being picked', () => {
    const w = eraserWorld();
    w.click(P(500, 0), { modifiers: SHIFT });
    expect(w.edges).toHaveLength(4);
    expect(w.faces).toHaveLength(1);
    expect(w.edges.filter((e) => e.hidden)).toHaveLength(1);
    w.hoverAt(P(500, 0));
    expect(w.hover.edges.size).toBe(0);
  });

  it('Ctrl softens, and Ctrl+Shift brings the edge back when hidden geometry is shown', () => {
    const w = eraserWorld();
    w.click(P(500, 0), { modifiers: CTRL });
    expect(w.edges.filter((e) => e.soft)).toHaveLength(1);
    w.renderer.setShowHidden(true);
    w.click(P(500, 0), { modifiers: { selectSubtract: true, unsoften: true } });
    expect(w.edges.filter((e) => e.soft || e.hidden)).toHaveLength(0);
  });

  it('a drag that touches nothing changes nothing', () => {
    const w = eraserWorld();
    w.drag([P(3000, 3000), P(3500, 3500)]);
    expect(w.edges).toHaveLength(4);
    expect(w.history.canUndo).toBe(true); // only the setup drawing
  });

  it('leaves the shared hover style as it found it when the tool is switched', () => {
    const w = eraserWorld();
    w.use(new SelectTool());
    expect(w.hover.style).toBe('select');
  });
});

describe('transform tools', () => {
  function selectedSquare() {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.selection.set([], [w.faces[0]!.id]);
    return w;
  }

  it('moves a selected face and undoes the transform as one local edit', () => {
    const w = selectedSquare();
    const tool = new MoveTool();
    w.use(tool);
    w.click(P(500, 500));
    expect(tool.onVcbInput('0,0,500mm')).toBe(true);
    expect([...w.model.root.vertices.values()].every((vertex) => vertex.position.z === 500)).toBe(true);
    w.history.undo();
    expect([...w.model.root.vertices.values()].every((vertex) => vertex.position.z === 0)).toBe(true);
  });

  it('copies a selection into an array as one undo step', () => {
    const w = selectedSquare();
    const tool = new MoveTool();
    w.use(tool);
    w.click(P(500, 500));
    tool.onAction({ type: 'toggleCopy' });
    expect(tool.onVcbInput('2000,0,0')).toBe(true);
    expect(tool.onVcbInput('5x')).toBe(true);
    expect(w.faces).toHaveLength(6);
    expect(w.edges).toHaveLength(24);
    w.history.undo();
    expect(w.faces).toHaveLength(1);
    expect(w.edges).toHaveLength(4);
  });

  it('rotates a selection around a face normal with a typed angle', () => {
    const w = selectedSquare();
    const tool = new RotateTool();
    w.use(tool);
    const cornerId = [...w.model.root.vertices.values()].find((vertex) => vertex.position.equals(P(1000, 0)))!.id;
    w.click(P(500, 500));
    w.click(P(1500, 500));
    expect(tool.onVcbInput('90')).toBe(true);
    expect(w.model.root.vertices.get(cornerId)!.position.distanceTo(P(1000, 1000))).toBeLessThan(1e-6);
  });

  it('a typed angle turns the way the footer shows it, as the pointer does', () => {
    const turn = (how: 'pointer' | 'typed', degrees: number) => {
      const w = selectedSquare();
      const tool = new RotateTool();
      w.use(tool);
      const cornerId = [...w.model.root.vertices.values()].find((v) => v.position.equals(P(1000, 0)))!.id;
      w.click(P(500, 500));
      w.click(P(1500, 500));
      if (how === 'pointer') {
        w.hoverAt(P(500, 500 - 1000)); // a quarter turn clockwise seen from above
        expect(tool.vcbValue()).toBe('-90.0°');
        w.click(P(500, 500 - 1000));
      } else {
        expect(tool.onVcbInput(String(degrees))).toBe(true);
      }
      return w.model.root.vertices.get(cornerId)!.position.clone();
    };
    const byPointer = turn('pointer', -90);
    expect(turn('typed', -90).distanceTo(byPointer)).toBeLessThan(1e-6);
    expect(turn('typed', 90).distanceTo(byPointer)).toBeGreaterThan(1);
  });

  it('creates a radial copy array in one undo step', () => {
    const w = selectedSquare();
    const tool = new RotateTool();
    w.use(tool);
    w.click(P(-3000, -3000));
    w.click(P(-2000, -3000));
    tool.onAction({ type: 'toggleCopy' });
    expect(tool.onVcbInput('45')).toBe(true);
    expect(tool.onVcbInput('3x')).toBe(true);
    expect(w.faces).toHaveLength(4);
    w.history.undo();
    expect(w.faces).toHaveLength(1);
  });

  it('scales a selected face from a corner grip', () => {
    const w = selectedSquare();
    const tool = new ScaleTool();
    w.use(tool);
    w.click(P(1000, 1000));
    expect(tool.onVcbInput('2')).toBe(true);
    const xs = [...w.model.root.vertices.values()].map((vertex) => vertex.position.x);
    const ys = [...w.model.root.vertices.values()].map((vertex) => vertex.position.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2000, 6);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(2000, 6);
  });

  it('scales a selected face to an explicitly typed target size', () => {
    const w = selectedSquare();
    const tool = new ScaleTool();
    w.use(tool);
    w.click(P(1000, 1000));
    expect(tool.onVcbInput('500mm')).toBe(true);
    const xs = [...w.model.root.vertices.values()].map((vertex) => vertex.position.x);
    const ys = [...w.model.root.vertices.values()].map((vertex) => vertex.position.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(500, 6);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(500, 6);
  });
});

describe('LineTool: keyboard, typed values and units', () => {
  function lineWorld(view: 'top' | 'iso' = 'top') {
    const w = new World(view);
    const tool = new LineTool();
    w.use(tool);
    return { w, tool };
  }
  const lock = (tool: LineTool, axis: 'x' | 'y' | 'z' | 'parallel') => tool.onAction({ type: 'lockAxis', axis });

  it('draws an exact 3 m × 2 m room using only the keyboard (acceptance)', () => {
    const { w, tool } = lineWorld();
    expect(tool.onVcbInput('0,0,0')).toBe(true); // start at the origin
    lock(tool, 'x');
    expect(tool.onVcbInput('3')).toBe(true);
    lock(tool, 'y');
    expect(tool.onVcbInput('2')).toBe(true);
    lock(tool, 'x');
    expect(tool.onVcbInput('-3')).toBe(true);
    lock(tool, 'y');
    expect(tool.onVcbInput('-2')).toBe(true); // back to the start: closes the loop

    expect(w.edges).toHaveLength(4);
    expect(w.faces).toHaveLength(1);
    const xs = [...w.model.root.vertices.values()].map((v) => v.position.x);
    const ys = [...w.model.root.vertices.values()].map((v) => v.position.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(3000, 6);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(2000, 6);
    expect(tool.statusText()).toMatch(/Click the start point/); // chain ended
  });

  it('applies a typed length along the direction of the pointer', () => {
    const { w, tool } = lineWorld();
    w.click(P(0, 0));
    w.hoverAt(P(1200, 0)); // pointing along +X, ground only
    expect(tool.onVcbInput('2.5')).toBe(true);
    const e = w.edges[0]!;
    expect(e.end.position.distanceTo(P(2500, 0))).toBeLessThan(1e-6);
    expect(e.end.position.y).toBeCloseTo(0, 6);
  });

  it('flips direction for a negative length and honours explicit units', () => {
    const { w, tool } = lineWorld();
    w.click(P(0, 0));
    w.hoverAt(P(1200, 0));
    expect(tool.onVcbInput('-250cm')).toBe(true);
    expect(w.edges[0]!.end.position.x).toBeCloseTo(-2500, 6);
    w.hoverAt(P(-2500, 1000));
    expect(tool.onVcbInput('500mm')).toBe(true);
    expect(w.edges).toHaveLength(2);
    expect(w.edges[1]!.length()).toBeCloseTo(500, 6);
  });

  it('reads bare numbers in the display unit', () => {
    const { w, tool } = lineWorld();
    w.units.setUnit('mm');
    w.click(P(0, 0));
    w.hoverAt(P(1200, 0));
    expect(tool.onVcbInput('1500')).toBe(true);
    expect(w.edges[0]!.length()).toBeCloseTo(1500, 6);
  });

  it('a lock sets the direction of a typed length, on the side the pointer is on', () => {
    const { w, tool } = lineWorld();
    w.click(P(0, 0));
    w.hoverAt(P(-1500, 800)); // pointer to the left
    lock(tool, 'x');
    w.hoverAt(P(-1500, 800));
    expect(tool.onVcbInput('2')).toBe(true);
    expect(w.edges[0]!.end.position.distanceTo(P(-2000, 0))).toBeLessThan(1e-6);
  });

  it('a real pointer move decides which side a typed length goes, and a negative value flips it', () => {
    const { w, tool } = lineWorld();
    w.click(P(1000, 1000));
    w.send('move', P(-500, 3000)); // the pointer moves to the left of the start
    lock(tool, 'x');
    w.send('move', P(-500, 3000), { replay: true }); // the app's re-check after the arrow key
    expect(tool.onVcbInput('-1')).toBe(true); // -1 m on the pointer's side, so to the right
    expect(w.edges[0]!.end.position.distanceTo(P(2000, 1000))).toBeLessThan(1e-6);
  });

  it('a replayed pointer event does not change the typed direction', () => {
    const { w, tool } = lineWorld();
    w.click(P(0, 0));
    lock(tool, 'y');
    w.send('move', P(2000, -1500), { replay: true }); // below the start, but only a re-check
    expect(tool.onVcbInput('2')).toBe(true);
    expect(w.edges[0]!.end.position.distanceTo(P(0, 2000))).toBeLessThan(1e-6); // +Y, not towards the replay
  });

  it('accepts absolute points, and relative points in brackets', () => {
    const { w, tool } = lineWorld();
    w.click(P(1000, 1000));
    expect(tool.onVcbInput('3,2,0')).toBe(true); // absolute, metres
    expect(w.edges[0]!.end.position.distanceTo(P(3000, 2000))).toBeLessThan(1e-6);
    expect(tool.onVcbInput('[1,-0.5]')).toBe(true); // relative, z defaults to 0
    expect(w.edges[1]!.end.position.distanceTo(P(4000, 1500))).toBeLessThan(1e-6);
    expect(tool.onVcbInput('[0,0,0.75]')).toBe(true);
    expect(w.edges[2]!.end.position.distanceTo(P(4000, 1500, 750))).toBeLessThan(1e-6);
  });

  it('rejects what it cannot use and changes nothing', () => {
    const { w, tool } = lineWorld();
    expect(tool.onVcbInput('2')).toBe(false); // no start yet
    expect(tool.onVcbInput('[1,2]')).toBe(false);
    expect(tool.onVcbInput('1,2')).toBe(false); // two values is neither a length nor a point
    w.click(P(0, 0));
    expect(tool.onVcbInput('2')).toBe(false); // pointer has not moved: no direction yet
    w.hoverAt(P(1000, 0));
    for (const bad of ['0', 'abc', '2ft', '1,2', '[1,2,3,4]', '1,,2']) {
      expect(tool.onVcbInput(bad), bad).toBe(false);
    }
    expect(w.edges).toHaveLength(0);
  });

  it('shows the length of the segment being drawn, in the display unit', () => {
    const { w, tool } = lineWorld();
    expect(tool.vcbValue!()).toBe('');
    w.click(P(0, 0));
    w.hoverAt(P(2500, 0));
    expect(tool.vcbValue!()).toBe('2.500m');
    w.units.setUnit('mm');
    expect(tool.vcbValue!()).toBe('2500mm');
    w.units.setUnit('cm');
    expect(tool.vcbValue!()).toBe('250.0cm');
    expect(tool.vcbLabel()).toBe('Length');
  });

  it('switching the unit reformats values without touching the geometry', () => {
    const { w, tool } = lineWorld();
    w.draw(P(0, 0), P(2500, 0), P(2500, 1500), P(0, 1500), P(0, 0));
    const before = JSON.stringify(snapshotOf(w));
    w.click(P(0, 0));
    w.hoverAt(P(1000, 0));
    const readings = (['m', 'cm', 'mm'] as const).map((u) => {
      w.units.setUnit(u);
      return tool.vcbValue!();
    });
    expect(new Set(readings).size).toBe(3);
    expect(JSON.stringify(snapshotOf(w))).toBe(before);
  });

  it('colours the rubber band by the inference it is on', () => {
    const { w } = lineWorld();
    w.click(P(0, 0));
    w.hoverAt(P(1500, 0));
    w.send('move', { x: w.px(P(1500, 0)).x, y: w.px(P(1500, 0)).y + 3 });
    expect(w.overlay.bandRole).toBe('axisX'); // red axis
    w.hoverAt(P(1500, 1500));
    expect(w.overlay.bandRole).toBe('ink');
  });

  it('the arrow-key lock is released after the segment is drawn', () => {
    const { w, tool } = lineWorld();
    w.click(P(0, 0));
    lock(tool, 'x');
    w.hoverAt(P(1000, 800));
    expect(w.inference.locked).toBe(true);
    w.click(P(1000, 800)); // click commits along the lock
    expect(w.inference.locked).toBe(false);
    expect(w.edges[0]!.end.position.y).toBeCloseTo(0, 6);
  });

  it('Esc forgets locks and remembered points; ending a chain keeps remembered points', () => {
    const { w, tool } = lineWorld();
    w.draw(P(1000, 1000), P(1000, 1400));
    w.hoverAt(P(1000, 1000));
    w.advance(600);
    w.hoverAt(P(1000, 1000));
    expect(w.inference.trackedPoints).toHaveLength(1);
    w.click(P(0, 0));
    w.click(P(0, 0), { clickCount: 2 }); // double click ends the chain
    expect(w.inference.trackedPoints).toHaveLength(1);
    w.click(P(0, 0));
    lock(tool, 'x');
    tool.cancel();
    expect(w.inference.locked).toBe(false);
    expect(w.inference.trackedPoints).toHaveLength(0);
  });

  it('starts a line aligned with a remembered point', () => {
    const { w } = lineWorld();
    w.draw(P(1000, 1000), P(1000, 1400));
    w.hoverAt({ x: w.px(P(1000, 1000)).x + 2, y: w.px(P(1000, 1000)).y + 2 });
    w.advance(600);
    w.hoverAt({ x: w.px(P(1000, 1000)).x + 2, y: w.px(P(1000, 1000)).y + 2 });
    // Click straight below the corner: snaps onto the dotted guide.
    const below = w.px(P(1000, -900));
    w.click({ x: below.x + 3, y: below.y });
    w.click(P(2500, -900));
    const e = w.edges.at(-1)!;
    expect(e.start.position.x).toBeCloseTo(1000, 6);
  });
});

function snapshotOf(w: World) {
  return [...w.model.root.vertices.values()].map((v) => v.position.toArray());
}

/** Each colour has one meaning. */
describe('what the tools draw in', () => {
  it('previews a copy in the selection blue, and a move in ink (Copy preview)', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.selection.set([], [w.faces[0]!.id]);
    const tool = new MoveTool(0); // above the size limit: the preview is its outline
    w.use(tool);
    w.click(P(500, 500));
    w.hoverAt(P(2500, 500));
    expect(w.overlay.segments!.length).toBeGreaterThan(0);
    expect(w.overlay.segmentsRole).toBe('ink');
    w.hoverAt(P(2500, 600), { copy: true });
    expect(w.overlay.segments!.length).toBeGreaterThan(0);
    expect(w.overlay.segmentsRole).toBe('selectionSpace');
    // Blue in both themes: the interface's accent.
    expect([LIGHT.selectionSpace, DARK.selectionSpace]).toEqual([0x2f6fed, 0x6c9bff]);
  });

  it('draws the edges a drag of the Eraser crosses in the danger red until release (Erase)', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.use(new EraserTool());
    const bottom = w.edges[0]!.id;
    const bytes = () => {
      const chunks = (
        w.renderer as unknown as {
          rootGeometry: { edgeChunks: Map<number, { geometry: BufferGeometry; edgeIds: Int32Array }> };
        }
      ).rootGeometry.edgeChunks;
      return [...chunks.values()].flatMap((c) =>
        [...c.edgeIds].map((id, i) => ({
          id,
          byte: (c.geometry.getAttribute('edgeColor') as BufferAttribute).array[i * 2],
        })),
      );
    };
    w.send('down', P(500, -300));
    w.send('move', P(500, 500), { pressed: true, dragged: true });
    expect(bytes().find((e) => e.id === bottom)!.byte).toBe(EDGE_COLOR_INDEX.erase);
    expect(w.edges).toHaveLength(4); // nothing is erased yet
    expect(EDGE_PALETTE.erase.getHex()).toBe(LIGHT.danger);
    w.send('up', P(500, 500), { pressed: false, dragged: true });
    expect(w.edges).toHaveLength(3);
    expect(bytes().some((e) => e.byte === EDGE_COLOR_INDEX.erase)).toBe(false);
  });

  it('draws a Dimension, from its first point, in ink', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(2000, 0));
    w.use(new DimensionTool());
    w.click(P(0, 0));
    w.hoverAt(P(1500, 800));
    expect(w.overlay.bandRole).toBe('ink');
    w.click(P(2000, 0));
    w.hoverAt(P(1000, 600));
    expect([w.overlay.segments!.length > 0, w.overlay.segmentsRole]).toEqual([true, 'ink']);
  });

  it('draws the Line rubber band pink when it runs parallel to the reference edge (Parallel rubber band)', () => {
    const w = new World('top');
    w.draw(P(0, 1000), P(1000, 2000));
    w.use(new LineTool());
    w.hoverAt(P(250, 1250));
    w.advance(EDGE_DWELL_MS + 20); // resting on the edge makes it the reference
    w.hoverAt(P(250, 1250));
    w.click(P(2000, 0));
    w.hoverAt(P(3000, 1000));
    expect((w.overlay.marker as { tooltip: string }).tooltip).toBe('Parallel to Edge');
    expect(w.overlay.bandRole).toBe('parallel');
    expect([LIGHT.parallel, DARK.parallel]).toEqual([0xdb2777, 0xf472b6]);
  });

  it('draws a Protractor arm in the guide colour', () => {
    const w = new World('top');
    w.use(new ProtractorTool());
    w.click(P(500, 500));
    w.click(P(1500, 500)); // the reference direction
    w.hoverAt(P(1500, 900));
    expect([w.overlay.band !== null, w.overlay.bandRole]).toEqual([true, 'guide']);
  });
});

describe('Alt places freely: the status hints', () => {
  it('say so in every tool that snaps, and that tool says it where it first snaps', () => {
    const dir = join(import.meta.dirname, '../src/tools');
    // The Tool interface and the abstract shape tools only declare or share the context; the tools that
    // use it, by defining it or by being a shape tool, give the hint.
    const abstract = ['Tool.ts', 'ShapeTool.ts', 'CircleLikeTool.ts'];
    const snapping = readdirSync(dir)
      .filter((f) => f.endsWith('Tool.ts') && !abstract.includes(f))
      .filter((f) => /inferenceContext|extends (ShapeTool|CircleLikeTool)/.test(readFileSync(join(dir, f), 'utf8')));
    expect(snapping.length).toBeGreaterThanOrEqual(13); // ten with their own context, and three shapes
    expect(snapping.filter((f) => !readFileSync(join(dir, f), 'utf8').includes('NO_SNAP_HINT'))).toEqual([]);
    expect(NO_SNAP_HINT).toMatch(/\bAlt\b/);
  });

  it('shows in the Line tool before and after the first point', () => {
    const w = new World('top');
    const tool = new LineTool();
    w.use(tool);
    expect(tool.statusText()).toContain(NO_SNAP_HINT);
    w.click(P(0, 0));
    expect(tool.statusText()).toContain(NO_SNAP_HINT);
  });
});

describe('touch toggles: what the modifier bar offers', () => {
  const dir = join(import.meta.dirname, '../src/tools');
  const tools = Object.values(createTools()).flat();

  /** The source of a tool's class and of the classes it extends, where the tool reads its keys. */
  function sourceOf(tool: object): string {
    let text = '';
    for (let c = tool.constructor; c && c.name && c.name !== 'Object'; c = Object.getPrototypeOf(c)) {
      const path = join(dir, `${c.name}.ts`);
      if (existsSync(path)) text += readFileSync(path, 'utf8');
    }
    return text;
  }

  const offered = (id: string) => tools.find((t) => t.id === id)?.touchToggles ?? [];

  it('offers each tool only toggles that its modifiers or actions read', () => {
    for (const tool of tools) {
      const source = sourceOf(tool);
      for (const control of controlsFor(tool.touchToggles)) {
        if (control.kind === 'flag') {
          // Inference reads Shift's lock and Alt's free placing for every tool that has an inference context.
          const inferred = ['lockInference', 'noSnap'].includes(control.flag) && !!tool.inferenceContext;
          const read = new RegExp(`\\.${control.flag}\\b`).test(source);
          expect(inferred || read, `${tool.id} reads ${control.flag}`).toBe(true);
        } else {
          expect(source, `${tool.id} handles ${control.action.type}`).toContain(`'${control.action.type}'`);
        }
      }
    }
  });

  it('offers the toggles the keys of each tool stand for', () => {
    expect(offered('move')).toEqual(expect.arrayContaining(['copy', 'axisLocks', 'lockInference', 'noSnap']));
    expect(offered('rotate')).toContain('copy');
    expect(offered('pushpull')).toContain('copy');
    expect(offered('scale')).toEqual(['fromCenter', 'uniform']);
    expect(offered('polygon')).toContain('inscribed');
    for (const id of ['line', 'arc', 'tape', 'protractor']) expect(offered(id), id).toContain('axisLocks');
    expect(offered('align')).toContain('flip');
    expect(offered('eraser')).toEqual(['eraserModes']);
    expect(offered('paint')).toEqual(['paintModes']);
    expect(offered('select')).toEqual(['selectModes']);
  });

  it('names each control once, so that a button is one thing', () => {
    const ids = Object.values(TOUCH_TOGGLES)
      .flat()
      .map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('the polygon button follows the tool: inscribed after a Ctrl tap, until the next one', () => {
    const w = new World('top');
    const tool = new PolygonTool();
    w.use(tool);
    expect(tool.toggleState('inscribed')).toBe(false);
    tool.onAction({ type: 'toggleFromCenter' });
    expect(tool.toggleState('inscribed')).toBe(true);
    tool.onAction({ type: 'toggleFromCenter' });
    expect(tool.toggleState('inscribed')).toBe(false);
  });
});

describe('Deselect', () => {
  it('clears the selection, then, with nothing selected, leaves the group', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.selection.set(
      w.edges.map((e) => e.id),
      w.faces.map((f) => f.id),
    );
    const calls: string[] = [];
    const model = { leave: () => void calls.push('leave') };
    deselect(w.selection, model);
    expect([w.selection.size, calls]).toEqual([0, []]);
    deselect(w.selection, model);
    expect(calls).toEqual(['leave']);
  });

  it('is a command with a key, that the Esc of the Select tool shares', () => {
    const keymap = new Keymap(commandsFor([]));
    expect(keymap.commands.map((c) => c.id)).toContain('deselect');
    expect(keymap.lookup({ key: 'a', ctrl: true, shift: true })).toBe('deselect');
    expect(keymap.lookup({ key: 'a', ctrl: true })).toBe('selectAll');
  });
});
