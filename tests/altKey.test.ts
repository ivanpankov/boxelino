/** Alt held to place freely, from the key and pointer events to what the tools are told. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InputManager } from '../src/input/InputManager';
import type { InputHandler, ToolPointerEvent } from '../src/input/types';

function setup() {
  const window = new EventTarget();
  vi.stubGlobal('window', window);
  // oxlint-disable-next-line no-extraneous-class -- an empty stand-in; `instanceof HTMLElement` is all that is asked of it.
  vi.stubGlobal('HTMLElement', class {});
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
    action: () => {},
    vcb: () => {},
    vcbActive: () => false,
    command: () => {},
  } as unknown as InputHandler;
  const input = new InputManager(target as unknown as HTMLElement, handler);

  const pointer = (type: string, over: object = {}): Event => {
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
    const event = Object.assign(new Event(type, { cancelable: true }), props);
    target.dispatchEvent(event);
    return event;
  };
  const key = (type: 'keydown' | 'keyup', k: string, over: object = {}): Event => {
    const props = { key: k, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, repeat: false, ...over };
    const event = Object.assign(new Event(type, { cancelable: true }), props);
    Object.defineProperty(event, 'timeStamp', { value: 1000 });
    window.dispatchEvent(event);
    return event;
  };
  return { input, sent, pointer, key, window };
}

beforeEach(() => void vi.stubGlobal('window', new EventTarget()));
afterEach(() => vi.unstubAllGlobals());

describe('Alt held with the pointer', () => {
  it('reports no snap while Alt is down, and hovers again on release without the pointer moving', () => {
    const { sent, pointer, key } = setup();
    pointer('pointermove');
    sent.length = 0;
    key('keydown', 'Alt', { altKey: true });
    expect(sent).toMatchObject([{ type: 'move', x: 100, y: 200, modifiers: { noSnap: true } }]);
    sent.length = 0;
    key('keyup', 'Alt');
    expect(sent).toMatchObject([{ type: 'move', x: 100, y: 200, modifiers: { noSnap: false } }]);
  });

  it('keeps Alt from opening a menu bar after the pointer moved with it', () => {
    const { pointer, key } = setup();
    key('keydown', 'Alt', { altKey: true });
    pointer('pointermove', { altKey: true });
    expect(key('keyup', 'Alt').defaultPrevented).toBe(true);
  });

  it('keeps it after a press with Alt held, too', () => {
    const { pointer, key } = setup();
    key('keydown', 'Alt', { altKey: true });
    pointer('pointerdown', { altKey: true });
    pointer('pointerup', { altKey: true });
    expect(key('keyup', 'Alt').defaultPrevented).toBe(true);
  });

  it('leaves a lone Alt tap alone, so the menu bar still opens', () => {
    const { key } = setup();
    key('keydown', 'Alt', { altKey: true });
    expect(key('keyup', 'Alt').defaultPrevented).toBe(false);
  });

  it('is not an Alt used with the pointer when the pointer moved before Alt was pressed', () => {
    const { pointer, key } = setup();
    pointer('pointermove');
    key('keydown', 'Alt', { altKey: true });
    expect(key('keyup', 'Alt').defaultPrevented).toBe(false);
  });

  it('forgets the use after the key is up, and across a blur', () => {
    const { pointer, key, window } = setup();
    key('keydown', 'Alt', { altKey: true });
    pointer('pointermove', { altKey: true });
    key('keyup', 'Alt');
    key('keydown', 'Alt', { altKey: true });
    expect(key('keyup', 'Alt').defaultPrevented).toBe(false); // a new, lone tap
    key('keydown', 'Alt', { altKey: true });
    pointer('pointermove', { altKey: true });
    window.dispatchEvent(new Event('blur'));
    key('keydown', 'Alt', { altKey: true });
    expect(key('keyup', 'Alt').defaultPrevented).toBe(false);
  });
});
