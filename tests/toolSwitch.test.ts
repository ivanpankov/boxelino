import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InputManager } from '../src/input/InputManager';
import type { InputHandler, ToolPointerEvent } from '../src/input/types';
import { createTools } from '../src/tools/catalog';
import { ScaleTool } from '../src/tools/ScaleTool';
import { ToolManager } from '../src/tools/ToolManager';
import { P, World } from './helpers';

/** A tool taken up by its key shows what it shows at once, without the pointer having to move. */
describe('switching tools', () => {
  it('clears the old display before the new tool activates, so what activating draws stays', () => {
    const w = new World('top');
    const ring = [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)];
    w.draw(...ring, ring[0]!);
    w.selection.set(
      w.edges.map((e) => e.id),
      [],
    );
    const log: string[] = [];
    const setGrips = w.ctx.overlay.setGrips.bind(w.ctx.overlay);
    w.ctx.overlay.setGrips = (points, active) => {
      log.push(`grips:${points.length}`);
      setGrips(points, active);
    };

    const manager = new ToolManager(
      { setLeftDragMode: () => {}, setTouchStyle: () => {}, setContextMenu: () => {} } as never,
      w.ctx,
    );
    manager.onSwitch = () => log.push('clear');
    manager.onChange = () => log.push('changed');
    manager.register(new ScaleTool());
    manager.activate('scale');

    expect(log[0]).toBe('clear');
    expect(log.at(-1)).toBe('changed');
    expect(w.overlay.grips.length).toBeGreaterThan(0);
  });

  it('tells the input how a finger works: Select drags, Line aims, Orbit moves the camera', () => {
    const w = new World('top');
    const set: string[] = [];
    const input = {
      setLeftDragMode: (mode: string | null) => set.push(`camera:${mode}`),
      setTouchStyle: (style: string) => set.push(`touch:${style}`),
      setContextMenu: (on: boolean) => set.push(`menu:${on}`),
    };
    const manager = new ToolManager(input as never, w.ctx);
    for (const tool of Object.values(createTools()).flat()) manager.register(tool);
    const after = (id: string) => {
      set.length = 0;
      manager.activate(id);
      return [...set];
    };
    expect(after('select')).toEqual(['camera:null', 'touch:drag', 'menu:true']);
    expect(after('line')).toEqual(['camera:null', 'touch:aim', 'menu:false']);
    expect(after('eraser')).toEqual(['camera:null', 'touch:drag', 'menu:false']);
    expect(after('orbit')).toEqual(['camera:orbit', 'touch:aim', 'menu:false']);
  });
});

describe('InputManager.hoverAgain', () => {
  beforeEach(() => void vi.stubGlobal('window', new EventTarget()));
  afterEach(() => void vi.unstubAllGlobals());

  function setup() {
    const target = Object.assign(new EventTarget(), {
      style: {} as Record<string, string>,
      ownerDocument: { activeElement: null, body: null },
      getBoundingClientRect: () => ({ left: 10, top: 20, width: 800, height: 600 }),
      setPointerCapture: () => {},
      releasePointerCapture: () => {},
    });
    const sent: ToolPointerEvent[] = [];
    const handler = {
      pointer: (e: ToolPointerEvent) => void sent.push(e),
      aimEnded: () => {},
      contextMenu: () => {},
      action: () => {},
      vcb: () => {},
      vcbActive: () => false,
      command: () => {},
    } as unknown as InputHandler;
    const input = new InputManager(target as unknown as HTMLElement, handler);

    function fire(type: string, over: object = {}): void {
      const props = {
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
        clientX: 110,
        clientY: 220,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        ...over,
      };
      target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props));
    }

    /** What `hoverAgain` sends. */
    function again(): ToolPointerEvent[] {
      sent.length = 0;
      input.hoverAgain();
      return [...sent];
    }

    return { input, sent, fire, again };
  }

  it('sends a hover move where the pointer rests', () => {
    const { fire, again } = setup();
    fire('pointermove');
    expect(again()).toMatchObject([{ type: 'move', x: 100, y: 200, pressed: false, dragged: false }]);
  });

  it('sends nothing before the pointer has been over the viewport, or once it has left', () => {
    const { fire, again } = setup();
    expect(again()).toEqual([]);
    fire('pointermove');
    fire('pointerleave'); // to the toolbar, a menu or another window
    expect(again()).toEqual([]);
    fire('pointermove');
    expect(again()).toHaveLength(1);
  });

  it('sends nothing during a drag, and hovers again after it', () => {
    const { fire, again } = setup();
    fire('pointerdown');
    expect(again()).toEqual([]);
    fire('pointerup');
    expect(again()).toHaveLength(1);
  });

  it('hovers again after a click, which may have changed what is under the pointer', () => {
    const { sent, fire } = setup();
    fire('pointerdown');
    sent.length = 0;
    fire('pointerup');
    expect(sent).toMatchObject([{ type: 'up' }, { type: 'move', x: 100, y: 200, pressed: false }]);
  });

  it('does not hover after a drag released outside the viewport', () => {
    const { sent, fire } = setup();
    fire('pointerdown');
    sent.length = 0;
    fire('pointerup', { clientX: 5 }); // left of the viewport, which starts at 10
    expect(sent).toMatchObject([{ type: 'up' }]);
  });

  it('hovers again after a key that is used, and not after one that is not', () => {
    const { input, sent, fire } = setup();
    fire('pointermove');
    sent.length = 0;
    expect(input.handleKey({ key: 'enter' })).toBe(true);
    expect(sent).toMatchObject([{ type: 'move', x: 100, y: 200 }]);
    sent.length = 0;
    expect(input.handleKey({ key: 'f13' })).toBe(false);
    expect(sent).toEqual([]);
  });

  it('does not hover when a second pointer cancels the first', () => {
    const { sent, fire } = setup();
    fire('pointerdown');
    sent.length = 0;
    fire('pointerdown', { pointerId: 2 });
    expect(sent).toEqual([]);
  });

  it('sends nothing for touch, which has no hover', () => {
    const { fire, again } = setup();
    fire('pointerdown', { pointerType: 'touch' });
    fire('pointerup', { pointerType: 'touch' });
    expect(again()).toEqual([]);
  });
});
