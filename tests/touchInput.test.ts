import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InputManager } from '../src/input/InputManager';
import type { InputHandler, ToolAction, ToolPointerEvent } from '../src/input/types';

/** InputManager with fingers: the touch path, fed DOM-like pointer events, without a browser. */
describe('InputManager with touch', () => {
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
    const log: string[] = [];
    const pointers: ToolPointerEvent[] = [];
    const actions: ToolAction[] = [];
    const handler: InputHandler = {
      orbit: (i) => void log.push(`orbit${i.begin ? '+' : ''}`),
      pan: (i) => void log.push(`pan${i.begin ? '+' : ''}`),
      zoom: (i) => void log.push(`zoom:${i.factor > 1 ? 'in' : 'out'}`),
      twist: () => void log.push('twist'),
      endViewGesture: () => void log.push('end'),
      pointer: (e) => {
        pointers.push(e);
        log.push(`${e.type}${e.pressed ? '*' : ''}@${Math.round(e.x)},${Math.round(e.y)}`);
      },
      aimEnded: () => void log.push('aimEnded'),
      contextMenu: (x, y) => void log.push(`contextMenu@${Math.round(x)},${Math.round(y)}`),
      action: (a) => {
        actions.push(a);
        log.push(a.type);
      },
      command: () => {},
      vcb: () => {},
      vcbActive: () => false,
    };
    const input = new InputManager(target as unknown as HTMLElement, handler);
    let now = 1000;

    /** A pointer event at viewport (x, y), `ms` after the last one. */
    function fire(
      type: string,
      id: number,
      x: number,
      y: number,
      { ms = 16, pointerType = 'touch', stamp = undefined as number | undefined, buttons = 0 } = {},
    ): void {
      now += ms;
      const props = {
        pointerId: id,
        pointerType,
        button: 0,
        buttons,
        clientX: x + 10,
        clientY: y + 20,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
      };
      const e = Object.assign(new Event(type, { cancelable: true }), props);
      Object.defineProperty(e, 'timeStamp', { value: stamp ?? now });
      target.dispatchEvent(e);
    }
    const take = () => log.splice(0);
    return { input, fire, take, pointers, actions };
  }

  it('aims while the finger is down, clicks where it lifts, then ends the aim', () => {
    const { fire, take, pointers } = setup();
    fire('pointerdown', 1, 100, 100);
    fire('pointermove', 1, 150, 120);
    fire('pointerup', 1, 152, 121);
    expect(take()).toEqual(['move@100,100', 'move@150,120', 'down*@152,121', 'up@152,121', 'aimEnded']);
    expect(pointers.every((e) => e.pointerType === 'touch' && e.thresholds.pickRadius === 20)).toBe(true);
  });

  it('sends a double click on the second lift', () => {
    const { fire, take } = setup();
    fire('pointerdown', 1, 100, 100);
    fire('pointerup', 1, 100, 100);
    take();
    fire('pointerdown', 2, 102, 101, { ms: 150 });
    fire('pointerup', 2, 102, 101);
    expect(take()).toEqual(['move@102,101', 'down*@102,101', 'doubleClick*@102,101', 'up@102,101', 'aimEnded']);
  });

  it('clicks nothing when the finger lifts outside the viewport', () => {
    const { fire, take } = setup();
    fire('pointerdown', 1, 100, 100);
    fire('pointermove', 1, -30, 100);
    fire('pointerup', 1, -30, 100);
    expect(take()).toEqual(['move@100,100', 'move@-30,100', 'aimEnded']);
  });

  it('presses, drags and releases in a drag tool', () => {
    const { input, fire, take } = setup();
    input.setTouchStyle('drag');
    fire('pointerdown', 1, 100, 100);
    fire('pointermove', 1, 200, 100);
    fire('pointerup', 1, 200, 100);
    expect(take()).toEqual(['down*@100,100', 'move*@200,100', 'up@200,100']);
  });

  it('drags the view with one finger when a camera tool is active', () => {
    const { input, fire, take } = setup();
    input.setLeftDragMode('orbit');
    fire('pointerdown', 1, 100, 100);
    fire('pointermove', 1, 130, 100);
    fire('pointermove', 1, 160, 100);
    fire('pointerup', 1, 160, 100);
    expect(take()).toEqual(['orbit+', 'orbit', 'end']);
    input.setLeftDragMode(null);
    fire('pointerdown', 2, 100, 100, { ms: 1000 });
    expect(take()).toEqual(['move@100,100']); // back to aiming
  });

  it('pans and pinches with two fingers, ending the aim without a click', () => {
    const { fire, take } = setup();
    fire('pointerdown', 1, 100, 300);
    fire('pointerdown', 2, 300, 300, { ms: 200 });
    fire('pointermove', 2, 360, 300);
    fire('pointerup', 1, 100, 300);
    fire('pointerup', 2, 360, 300);
    expect(take()).toEqual(['move@100,300', 'aimEnded', 'pan+', 'zoom:in', 'end']);
  });

  it('abandons a drag tool’s drag when a second finger comes, instead of cancelling', () => {
    const { input, fire, take } = setup();
    input.setTouchStyle('drag');
    fire('pointerdown', 1, 100, 100);
    fire('pointermove', 1, 200, 150);
    fire('pointerdown', 2, 400, 300);
    expect(take()).toEqual(['down*@100,100', 'move*@200,150', 'abandon']);
  });

  it('undoes on a quick two-finger tap and redoes on a three-finger one', () => {
    const { fire, take, actions } = setup();
    fire('pointerdown', 1, 100, 100);
    fire('pointerdown', 2, 200, 100, { ms: 10 });
    fire('pointerup', 1, 100, 100, { ms: 60 });
    fire('pointerup', 2, 200, 100, { ms: 10 });
    fire('pointerdown', 3, 100, 100, { ms: 500 });
    fire('pointerdown', 4, 200, 100, { ms: 10 });
    fire('pointerdown', 5, 300, 100, { ms: 10 });
    for (const id of [3, 4, 5]) fire('pointerup', id, 100, 100, { ms: 20 });
    expect(actions.map((a) => a.type)).toEqual(['undo', 'redo']);
    expect(take().filter((s) => s.startsWith('down'))).toEqual([]);
  });

  it('keeps sending cancel for a second mouse or pen pointer', () => {
    const { fire, actions } = setup();
    fire('pointermove', 1, 100, 100, { pointerType: 'pen' }); // hovering: it drives the tool as a mouse
    fire('pointerdown', 1, 100, 100, { pointerType: 'pen', buttons: 1 });
    fire('pointerdown', 2, 200, 100, { pointerType: 'pen', buttons: 1 });
    expect(actions.map((a) => a.type)).toEqual(['cancel']);
  });

  it('re-sends the hover only while a finger aims', () => {
    const { input, fire, take } = setup();
    fire('pointerdown', 1, 100, 100);
    take();
    input.setModifierOverride('lockInference', true);
    expect(take()).toEqual(['move@100,100']);
    fire('pointerup', 1, 100, 100);
    take();
    input.setModifierOverride('lockInference', null);
    input.hoverAgain();
    expect(take()).toEqual([]);
  });

  it('ends an aim when the window loses the focus', () => {
    const { fire, take } = setup();
    fire('pointerdown', 1, 100, 100);
    take();
    window.dispatchEvent(new Event('blur'));
    expect(take()).toEqual(['aimEnded']);
  });

  describe('a finger that rests', () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    it('opens the context menu where it rests, in a tool that has one, and does nothing else on its lift', () => {
      const { input, fire, take } = setup();
      input.setTouchStyle('drag');
      input.setContextMenu(true);
      fire('pointerdown', 1, 100, 100, { stamp: performance.now() });
      take();
      vi.advanceTimersByTime(600);
      expect(take()).toEqual(['abandon', 'contextMenu@100,100']);
      fire('pointerup', 1, 100, 100, { stamp: performance.now() });
      expect(take()).toEqual([]);
    });

    it('opens nothing in a tool without one, or when the finger lifts or moves first', () => {
      const { input, fire, take } = setup();
      input.setTouchStyle('drag');
      fire('pointerdown', 1, 100, 100, { stamp: performance.now() });
      vi.advanceTimersByTime(600);
      fire('pointerup', 1, 100, 100, { stamp: performance.now() });
      input.setContextMenu(true);
      take();
      fire('pointerdown', 2, 100, 100, { stamp: performance.now() });
      vi.advanceTimersByTime(300);
      fire('pointerup', 2, 100, 100, { stamp: performance.now() });
      vi.advanceTimersByTime(600);
      fire('pointerdown', 3, 100, 100, { stamp: performance.now() });
      fire('pointermove', 3, 160, 100, { stamp: performance.now() });
      vi.advanceTimersByTime(600);
      expect(take().filter((s) => s.startsWith('contextMenu'))).toEqual([]);
    });
  });

  describe('a pen', () => {
    it('drives the tool as a mouse after a hover: hover, press, release', () => {
      const { fire, take, pointers } = setup();
      fire('pointermove', 1, 100, 100, { pointerType: 'pen' });
      fire('pointerdown', 1, 100, 100, { pointerType: 'pen', buttons: 1 });
      fire('pointerup', 1, 100, 100, { pointerType: 'pen' });
      // The last move is the hover again after the click, as for a mouse.
      expect(take()).toEqual(['move@100,100', 'down*@100,100', 'up@100,100', 'move@100,100']);
      expect(pointers.every((p) => p.pointerType === 'pen')).toBe(true);
    });

    it('aims and lifts like a finger when nothing hovered before it', () => {
      const { fire, take, pointers } = setup();
      fire('pointerdown', 1, 100, 100, { pointerType: 'pen', buttons: 1, ms: 5000 });
      fire('pointermove', 1, 150, 120, { pointerType: 'pen', buttons: 1 });
      fire('pointerup', 1, 152, 121, { pointerType: 'pen' });
      expect(take()).toEqual(['move@100,100', 'move@150,120', 'down*@152,121', 'up@152,121', 'aimEnded']);
      expect(pointers.every((p) => p.pointerType === 'pen')).toBe(true);
    });

    it('turns pen mode on at its first contact, and then a finger only orbits', () => {
      const { input, fire, take } = setup();
      let on = 0;
      input.onPenModeOn = () => on++;
      fire('pointermove', 1, 100, 100, { pointerType: 'pen' });
      fire('pointerdown', 1, 100, 100, { pointerType: 'pen', buttons: 1 });
      fire('pointerup', 1, 100, 100, { pointerType: 'pen' });
      expect(on).toBe(1);
      expect(input.penMode).toBe(true);
      take();
      fire('pointerdown', 2, 200, 200, { ms: 800 });
      fire('pointermove', 2, 240, 200);
      fire('pointermove', 2, 280, 200);
      fire('pointerup', 2, 280, 200);
      expect(take()).toEqual(['orbit+', 'orbit', 'end']);
    });

    it('does not give a palm beside the pen to the tool', () => {
      const { input, fire, take } = setup();
      input.setPenMode(true);
      fire('pointermove', 1, 100, 100, { pointerType: 'pen' });
      fire('pointerdown', 1, 100, 100, { pointerType: 'pen', buttons: 1 });
      take();
      fire('pointerdown', 2, 300, 300);
      fire('pointermove', 2, 340, 300);
      fire('pointerup', 2, 340, 300);
      expect(take()).toEqual([]);
    });

    it('leaves fingers drawing when pen mode was turned off', () => {
      const { input, fire, take } = setup();
      input.setPenMode(false);
      fire('pointermove', 1, 100, 100, { pointerType: 'pen' });
      fire('pointerdown', 1, 100, 100, { pointerType: 'pen', buttons: 1 });
      fire('pointerup', 1, 100, 100, { pointerType: 'pen' });
      take();
      fire('pointerdown', 2, 200, 200, { ms: 800 });
      fire('pointerup', 2, 200, 200);
      expect(take()).toEqual(['move@200,200', 'down*@200,200', 'up@200,200', 'aimEnded']);
    });
  });

  it('reports a finger once, after the last one is up: the layout answering must not move under a finger', () => {
    const { input, fire } = setup();
    const seen: string[] = [];
    input.onTouchOrPenSeen = (kind) => void seen.push(kind);
    fire('pointerdown', 1, 100, 100);
    fire('pointerdown', 2, 200, 100);
    fire('pointerup', 1, 100, 100);
    expect(seen).toEqual([]);
    fire('pointerup', 2, 200, 100);
    expect(seen).toEqual(['touch']);
    fire('pointerdown', 3, 100, 100);
    fire('pointerup', 3, 100, 100);
    expect(seen).toEqual(['touch']);
  });

  it('reports a pen on its first lift, and a mouse never', () => {
    const { input, fire } = setup();
    const seen: string[] = [];
    input.onTouchOrPenSeen = (kind) => void seen.push(kind);
    fire('pointerdown', 1, 100, 100, { pointerType: 'mouse' });
    fire('pointerup', 1, 100, 100, { pointerType: 'mouse' });
    expect(seen).toEqual([]);
    fire('pointerdown', 2, 100, 100, { pointerType: 'pen' });
    fire('pointerup', 2, 100, 100, { pointerType: 'pen' });
    expect(seen).toEqual(['pen']);
  });
});
