import type { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { enrichPointer } from '../src/app/enrichPointer';
import { thresholdsFor } from '../src/input/thresholds';
import type { ToolPointerEvent } from '../src/input/types';
import { TRACK_DWELL_MS } from '../src/render/InferenceEngine';
import { ArcTool } from '../src/tools/ArcTool';
import { CircleTool } from '../src/tools/CircleTool';
import { DimensionTool } from '../src/tools/DimensionTool';
import { LineTool } from '../src/tools/LineTool';
import { ProtractorTool } from '../src/tools/ProtractorTool';
import { PushPullTool } from '../src/tools/PushPullTool';
import { RectangleTool } from '../src/tools/RectangleTool';
import type { Tool } from '../src/tools/Tool';
import { ToolManager } from '../src/tools/ToolManager';
import { NO_MODIFIERS, P, World } from './helpers';

/**
 * Reference edge and point tracking: while the pointer rests, the app re-sends
 * its last event so that the hover timers fire. Events reach the tool here as in the app: through
 * `ToolManager`, and a re-sent one is the same raw event, enriched again.
 */
function session(tool: Tool, view: 'top' | 'iso' = 'top') {
  const w = new World(view);
  w.units.setUnit('m');
  const manager = new ToolManager(
    { setLeftDragMode: () => {}, setTouchStyle: () => {}, setContextMenu: () => {} } as never,
    w.ctx,
  );
  manager.register(tool);
  manager.activate(tool.id);

  const dispatch = (raw: ToolPointerEvent) => manager.pointer(enrichPointer(tool, raw, w.picker, w.inference));

  function send(
    type: ToolPointerEvent['type'],
    at: Vector3 | { x: number; y: number },
    over: Partial<ToolPointerEvent> = {},
  ): ToolPointerEvent {
    const { x, y } = 'z' in at ? w.px(at) : at;
    const raw: ToolPointerEvent = {
      type,
      x,
      y,
      pointerType: 'mouse',
      pressed: type === 'down' || type === 'doubleClick',
      dragged: false,
      clickCount: type === 'down' ? 1 : 0,
      modifiers: NO_MODIFIERS,
      thresholds: thresholdsFor('mouse'),
      time: w.now,
      pick: null,
      inference: null,
      ...over,
    };
    dispatch(raw);
    return raw;
  }

  /** The pointer rests, and the app re-sends `last`. */
  function rest(last: ToolPointerEvent): void {
    w.advance(TRACK_DWELL_MS + 40);
    dispatch({ ...last, time: w.now, replay: true });
  }

  const click = (at: Vector3) => {
    send('down', at);
    send('up', at);
  };

  /** Press at `from`, drag to `to` and release; returns the release. */
  const drag = (from: Vector3, to: Vector3) => {
    send('down', from);
    send('move', to, { pressed: true, dragged: true });
    return send('up', to, { dragged: true });
  };

  const positions = () =>
    [...w.model.root.vertices.values()].map((v) => v.position.toArray().map((n) => Math.round(n)));

  return { w, tool, send, rest, click, drag, positions };
}

describe('A resting pointer never presses, releases or double-clicks again', () => {
  /** A 1 m square on the ground, and a line 0.4 m above it, which shows over the square. */
  function underALine() {
    const s = session(new PushPullTool(), 'iso');
    s.w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    s.w.draw(P(700, 100, 400), P(900, 100, 400));
    return { ...s, onLine: P(800, 100, 400) };
  }

  it('a held Push/Pull press does not push to the height of what is beside it', () => {
    const { w, tool, send, rest, click, onLine } = underALine();
    const press = send('down', onLine);
    rest(press);
    expect(w.faces).toHaveLength(1);
    expect(w.history.undoLabel).toBe('Line');
    send('up', onLine);
    expect(w.faces).toHaveLength(1);
    expect(tool.statusText()).toMatch(/set the distance/);

    click(onLine); // a real second click there takes the line's height
    expect(Math.max(...[...w.model.root.faces.values()].flatMap((f) => f.outer.map((v) => v.position.z)))).toBeCloseTo(
      400,
      3,
    );
    expect(w.faces).toHaveLength(6);
  });

  it('nor does resting after the click that started the push', () => {
    const { w, tool, send, rest, onLine } = underALine();
    send('down', onLine);
    rest(send('up', onLine));
    expect(w.faces).toHaveLength(1);
    expect(tool.vcbValue!()).toBe('');
  });

  it('a held second press of a double click repeats the push once', () => {
    const { w, send, rest, click, positions } = session(new PushPullTool(), 'iso');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    click(P(500, 500));
    send('move', P(500, 500, 700));
    click(P(500, 500, 700)); // a push of 0.7 m, to be repeated

    const top = P(500, 500, 700);
    click(top);
    send('down', top, { clickCount: 2 });
    const double = send('doubleClick', top, { clickCount: 2 });
    const once = positions();
    expect(Math.max(...once.map((p) => p[2]!))).toBe(1400);
    rest(double);
    expect(positions()).toEqual(once);
  });

  for (const [name, tool] of [
    ['Rectangle', () => new RectangleTool()],
    ['Circle', () => new CircleTool()],
  ] as const) {
    it(`${name}: a press, a pause and then a drag still draws the shape`, () => {
      const { w, send, rest } = session(tool());
      rest(send('down', P(0, 0)));
      send('move', P(1000, 800), { pressed: true, dragged: true });
      send('up', P(1000, 800), { dragged: true });
      expect(w.faces).toHaveLength(1);
    });
  }

  for (const [name, tool] of [
    ['Arc', () => new ArcTool()],
    ['Dimension', () => new DimensionTool()],
    ['Protractor', () => new ProtractorTool()],
  ] as const) {
    it(`${name}: resting after a drag leaves the next step to the person`, () => {
      const t = tool();
      const { w, rest, drag } = session(t);
      const release = drag(P(0, 0), P(1000, 300));
      const waiting = t.statusText();
      rest(release);
      expect(t.statusText()).toBe(waiting);
      expect(w.history.canUndo).toBe(false);
    });
  }

  it('a re-sent move still reaches the tool', () => {
    const { w, send, rest, click } = session(new LineTool());
    click(P(0, 0));
    const move = send('move', P(1000, 300));
    w.overlay.band = null;
    rest(move);
    expect(w.overlay.band![1].distanceTo(P(1000, 300))).toBeLessThan(1);
  });
});
