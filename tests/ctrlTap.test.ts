/** A tap of Ctrl, from the key events to what the tools then do. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TAP_MS } from '../src/input/CtrlTap';
import { InputManager } from '../src/input/InputManager';
import { Keymap, commandsFor } from '../src/input/Keymap';
import type { InputHandler, ToolAction } from '../src/input/types';
import { createTools } from '../src/tools/catalog';
import { MoveTool } from '../src/tools/MoveTool';
import { PolygonTool } from '../src/tools/PolygonTool';
import { PushPullTool } from '../src/tools/PushPullTool';
import { RotateTool } from '../src/tools/RotateTool';
import { ScaleTool } from '../src/tools/ScaleTool';
import { TapeTool } from '../src/tools/TapeTool';
import type { Tool } from '../src/tools/Tool';
import { CTRL, P, World } from './helpers';

/** The window the input manager listens to, and the keys and buttons a person uses on it. */
function keyboard(tool: () => Tool | null = () => null) {
  const window = new EventTarget();
  vi.stubGlobal('window', window);
  // No event here comes from an element, so none is told apart from the viewport.
  // oxlint-disable-next-line no-extraneous-class -- an empty stand-in; `instanceof HTMLElement` is all that is asked of it.
  vi.stubGlobal('HTMLElement', class {});
  const canvas = Object.assign(new EventTarget(), { style: {} }) as unknown as HTMLElement;
  const actions: ToolAction['type'][] = [];
  const commands: string[] = [];
  const handler = {
    pointer: () => {},
    action: (a: ToolAction) => {
      actions.push(a.type);
      tool()?.onAction?.(a);
    },
    command: (id: string) => commands.push(id),
    vcb: () => {},
    vcbActive: () => false,
  } as unknown as InputHandler;
  const input = new InputManager(canvas, handler, new Keymap(commandsFor(Object.values(createTools()).flat())));

  let now = 1000;
  const send = (type: string, fields: object = {}) => {
    const event = new Event(type);
    const all = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, ...fields };
    for (const [name, value] of Object.entries({ ...all, timeStamp: now })) {
      Object.defineProperty(event, name, { value });
    }
    window.dispatchEvent(event);
  };
  const down = (key: string, fields: object = {}) => send('keydown', { key, ctrlKey: key === 'Control', ...fields });
  const up = (key: string, fields: object = {}) => send('keyup', { key, ...fields });
  return {
    input,
    actions,
    commands,
    send,
    down,
    up,
    wait: (ms: number) => (now += ms),
    tap: (key = 'Control') => {
      down(key);
      now += 80;
      up(key);
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('a tap of Ctrl', () => {
  const toggles = ['toggleCopy', 'toggleFromCenter'];
  let k: ReturnType<typeof keyboard>;
  beforeEach(() => {
    k = keyboard();
  });

  it('toggles what holding Ctrl means', () => {
    k.tap();
    expect(k.actions).toEqual(toggles);
    k.tap('Meta');
    expect(k.actions).toEqual([...toggles, ...toggles]);
  });

  it('is not a Ctrl shortcut', () => {
    k.down('Control');
    k.down('z', { ctrlKey: true });
    k.up('z', { ctrlKey: true });
    k.up('Control');
    expect(k.commands).toEqual(['undo']);
    expect(k.actions).toEqual([]);
  });

  it.each(['pointerdown', 'pointerup', 'wheel', 'blur'])('is not Ctrl held across a %s', (type) => {
    k.down('Control');
    k.send(type);
    k.up('Control');
    expect(k.actions).not.toContain('toggleCopy');
  });

  it('is not Ctrl held for long, however often the key repeats', () => {
    k.down('Control');
    k.wait(TAP_MS);
    k.down('Control', { repeat: true });
    k.wait(1);
    k.up('Control');
    expect(k.actions).toEqual([]);
  });

  it('is not Ctrl with another modifier', () => {
    k.down('Shift', { shiftKey: true });
    k.down('Control', { shiftKey: true });
    k.up('Control', { shiftKey: true });
    k.down('Control');
    k.down('Alt', { ctrlKey: true, altKey: true });
    k.up('Alt', { ctrlKey: true });
    k.up('Control');
    expect(k.actions).toEqual([]);
  });

  it('is not the key the shortcut editor is waiting past', () => {
    k.input.recordNextKey(() => {});
    k.tap();
    expect(k.actions).toEqual([]);
  });
});

describe('a tapped Ctrl in a tool', () => {
  /** A 1 m square, selected, and the tool in use, with the keyboard wired to it. */
  function square(tool: Tool) {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.selection.set([], [w.faces[0]!.id]);
    w.use(tool);
    return { w, k: keyboard(() => tool) };
  }

  it('copies with Move, for that one operation', () => {
    const tool = new MoveTool();
    const { w, k } = square(tool);
    w.click(P(500, 500));
    k.tap();
    expect(tool.statusText()).toContain('Copy on');
    expect(tool.onVcbInput('3000,0,0')).toBe(true);
    expect(w.faces).toHaveLength(2);
    expect(tool.statusText()).not.toContain('Copy on');
    w.selection.set([], [w.faces[0]!.id]);
    w.click(P(500, 500));
    expect(tool.onVcbInput('0,3000,0')).toBe(true);
    expect(w.faces).toHaveLength(2);
  });

  it('leaves held Ctrl working after a second tap', () => {
    const tool = new MoveTool();
    const { w, k } = square(tool);
    w.click(P(500, 500));
    k.tap();
    k.tap();
    expect(tool.statusText()).not.toContain('Copy on');
    w.click(P(3500, 500), { modifiers: CTRL });
    expect(w.faces).toHaveLength(2);
  });

  it('is forgotten on Esc', () => {
    const tool = new MoveTool();
    const { k } = square(tool);
    k.tap();
    tool.cancel();
    expect(tool.statusText()).not.toContain('Copy on');
  });

  it('copies with Rotate, for that one operation', () => {
    const tool = new RotateTool();
    const { w, k } = square(tool);
    w.click(P(-3000, -3000));
    w.click(P(-2000, -3000));
    k.tap();
    expect(tool.onVcbInput('90')).toBe(true);
    expect(w.faces).toHaveLength(2);
    expect(tool.statusText()).not.toContain('Copy on');
  });

  it('scales from the center, for that one operation', () => {
    const tool = new ScaleTool();
    const { w, k } = square(tool);
    w.click(P(1000, 1000));
    k.tap();
    // The input manager re-sends the pointer after a tap; here the move does it.
    w.hoverAt(P(1000, 1000));
    expect(tool.statusText()).toContain('From the center');
    expect(tool.onVcbInput('2')).toBe(true);
    const xs = [...w.model.root.vertices.values()].map((v) => v.position.x);
    expect(Math.min(...xs)).toBeCloseTo(-500, 6);
    expect(Math.max(...xs)).toBeCloseTo(1500, 6);
    expect(tool.statusText()).not.toContain('From the center');
  });

  it('keeps the starting face in Push/Pull, for that one operation', () => {
    const tool = new PushPullTool();
    const { w, k } = square(tool);
    w.selection.clear();
    // A first push makes a box; pushing its top again moves it, unless the starting face is kept.
    w.click(P(500, 500));
    expect(tool.onVcbInput('1000')).toBe(true);
    const top = () => w.px(P(500, 500, 1000));
    w.click(top());
    expect(tool.onVcbInput('1000')).toBe(true);
    expect(w.faces).toHaveLength(6);
    w.history.undo();
    w.click(top());
    k.tap();
    expect(tool.statusText()).toContain('Keeping the starting face');
    expect(tool.onVcbInput('1000')).toBe(true);
    expect(w.faces).toHaveLength(11);
    expect(tool.statusText()).not.toContain('Keeping');
  });

  it('turns Tape Measure guides off, until the next tap', () => {
    const tool = new TapeTool();
    const { k } = square(tool);
    k.tap();
    expect(tool.statusText()).toContain('Guides off');
    tool.cancel();
    expect(tool.statusText()).toContain('Guides off');
    k.tap();
    expect(tool.statusText()).toContain('Guides on');
  });

  it('switches the Polygon radius', () => {
    const tool = new PolygonTool();
    const { w, k } = square(tool);
    w.click(P(5000, 5000));
    expect(tool.statusText()).toContain('Ctrl: inscribed radius');
    k.tap();
    expect(tool.statusText()).toContain('Ctrl: circumscribed radius');
  });
});
