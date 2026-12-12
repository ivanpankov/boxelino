import { CtrlTap } from './CtrlTap';
import { type CommandId, type KeyCombo, Keymap } from './Keymap';
import { ModifierTracker } from './ModifierTracker';
import { pointerKind, thresholdsFor } from './thresholds';
import { routeKey } from './vcbKeys';
import type { InputHandler, PointerKind, ToolPointerEvent, ViewMode } from './types';

/**
 * The only place in the app that listens to DOM pointer, wheel and key events.
 * It turns raw input into camera intents, tool pointer events, tool actions, shortcuts
 * and measurements-box keys.
 */

const ORBIT_ZOOM_DRAG_SPEED = 0.01;
const WHEEL_SPEED = 0.0015;
const PINCH_WHEEL_SPEED = 0.01;

type GestureKind = ViewMode | 'tool';

interface Gesture {
  kind: GestureKind;
  pointerId: number;
  pointerType: PointerKind;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  begun: boolean;
  dragged: boolean;
}

export class InputManager {
  private readonly modifiers = new ModifierTracker();
  private readonly tap = new CtrlTap();
  private readonly pointers = new Set<number>();
  private readonly abort = new AbortController();
  private leftDrag: ViewMode | null = null;
  private gesture: Gesture | null = null;
  private suppressUntilAllUp = false;
  /** Whether the pointer was over the viewport at its last event: `last` is kept after it leaves. */
  private over = false;
  private last: { x: number; y: number; pointerType: PointerKind } | null = null;
  private lastDown = { time: 0, x: 0, y: 0, count: 0 };
  /**
   * Set when the pointer moved or was pressed over the viewport while Alt was down: that Alt was
   * used to place freely, so letting go of it must not open a menu bar.
   */
  private altUsed = false;
  /** Set while the shortcut editor waits for a key: the next key goes there instead. */
  private recording: ((combo: KeyCombo | null) => void) | null = null;

  constructor(
    private readonly target: HTMLElement,
    private readonly handler: InputHandler,
    /** Which key runs which command. */
    private readonly keymap: Keymap = new Keymap([]),
  ) {
    const { signal } = this.abort;
    target.style.touchAction = 'none';
    target.addEventListener('pointerdown', this.onPointerDown, { signal });
    target.addEventListener('pointermove', this.onPointerMove, { signal });
    target.addEventListener('pointerup', this.onPointerUp, { signal });
    target.addEventListener('pointercancel', this.onPointerCancel, { signal });
    target.addEventListener('pointerleave', this.onPointerLeave, { signal });
    target.addEventListener('wheel', this.onWheel, { signal, passive: false });
    target.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    window.addEventListener('keydown', this.onKeyDown, { signal });
    window.addEventListener('keyup', this.onKeyUp, { signal });
    window.addEventListener('blur', this.onBlur, { signal });
    // A button or the wheel used anywhere while Ctrl is down makes it a held key, not a tap.
    const interrupt = () => this.tap.interrupt();
    for (const type of ['pointerdown', 'pointerup', 'wheel'] as const) {
      window.addEventListener(type, interrupt, { signal, capture: true, passive: true });
    }
  }

  /** What a plain left-button drag does. `null` means it drives the active tool. */
  setLeftDragMode(mode: ViewMode | null): void {
    this.leftDrag = mode;
  }

  /** Lets non-keyboard sources (v2 modifier bar) force a modifier flag. */
  setModifierOverride(...args: Parameters<ModifierTracker['setOverride']>): void {
    this.modifiers.setOverride(...args);
    this.refreshHover();
  }

  /**
   * Sends a hover move where the mouse or pen rests over the viewport, so that the tool shows its
   * hover without waiting for the pointer to move: after a tool switch, a click or a key. Does
   * nothing during a drag, or when the pointer is elsewhere.
   */
  hoverAgain(): void {
    if (this.over && !this.gesture && !this.suppressUntilAllUp && this.last?.pointerType !== 'touch') {
      this.refreshHover();
    }
  }

  dispose(): void {
    this.abort.abort();
  }

  /**
   * Hands the next key press (with its modifiers) to `callback` instead of running it, for the
   * shortcut editor, wherever the focus is. Esc on its own cancels with null.
   */
  recordNextKey(callback: (combo: KeyCombo | null) => void): void {
    this.recording = callback;
  }

  /** Stops waiting for a key without one. */
  cancelRecording(): void {
    this.recording = null;
  }

  // ---------------------------------------------------------------- pointer

  /**
   * A press on the viewport gives the keys back to the shortcuts: a control reached by keyboard
   * keeps its focus until then, and the press itself would not move it (it is cancelled).
   */
  private takeKeyboard(): void {
    const focused = this.target.ownerDocument?.activeElement as HTMLElement | null | undefined;
    if (focused && focused !== this.target.ownerDocument.body) focused.blur();
  }

  private local(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const rect = this.target.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private contains(x: number, y: number): boolean {
    const { width, height } = this.target.getBoundingClientRect();
    return x >= 0 && y >= 0 && x < width && y < height;
  }

  private syncModifiers(e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean {
    return this.modifiers.setHeld({
      shift: e.shiftKey,
      ctrl: e.ctrlKey || e.metaKey,
      alt: e.altKey,
    });
  }

  private kindFor(e: PointerEvent): GestureKind | null {
    if (e.button === 1) return e.shiftKey ? 'pan' : 'orbit';
    if (e.button === 0) {
      if (this.leftDrag === null) return 'tool';
      return e.shiftKey && this.leftDrag === 'orbit' ? 'pan' : this.leftDrag;
    }
    return null;
  }

  private emitPointer(
    type: ToolPointerEvent['type'],
    x: number,
    y: number,
    pointerType: PointerKind,
    extra: { pressed: boolean; dragged: boolean; clickCount: number },
  ): void {
    this.handler.pointer({
      type,
      x,
      y,
      pointerType,
      ...extra,
      modifiers: this.modifiers.state,
      thresholds: thresholdsFor(pointerType),
      time: performance.now(),
      pick: null,
      inference: null,
    });
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.syncModifiers(e);
    if (e.altKey) this.altUsed = true;
    this.takeKeyboard();
    if (this.pointers.size > 0) {
      // A second pointer never counts as a click: it cancels whatever the first one was doing.
      this.pointers.add(e.pointerId);
      this.suppressUntilAllUp = true; // first: cancelling must not hover where the first pointer was
      this.cancelGesture();
      return;
    }
    this.pointers.add(e.pointerId);
    this.suppressUntilAllUp = false;
    this.over = true;

    const kind = this.kindFor(e);
    if (kind === null) return;
    e.preventDefault();
    try {
      this.target.setPointerCapture(e.pointerId);
    } catch {
      /* capture can fail for synthetic events; dragging still works while inside the canvas */
    }

    const { x, y } = this.local(e);
    const pointerType = pointerKind(e.pointerType);
    this.last = { x, y, pointerType };
    this.gesture = {
      kind,
      pointerId: e.pointerId,
      pointerType,
      startX: x,
      startY: y,
      lastX: x,
      lastY: y,
      begun: false,
      dragged: false,
    };
    if (kind !== 'tool') return;

    const th = thresholdsFor(e.pointerType);
    const d = this.lastDown;
    const isRepeat = e.timeStamp - d.time <= th.doubleClickMs && Math.hypot(x - d.x, y - d.y) <= th.doubleClickDist;
    const clickCount = isRepeat ? d.count + 1 : 1;
    this.lastDown = { time: e.timeStamp, x, y, count: clickCount };

    const extra = { pressed: true, dragged: false, clickCount };
    this.emitPointer('down', x, y, pointerType, extra);
    if (clickCount === 2) this.emitPointer('doubleClick', x, y, pointerType, extra);
  };

  private onPointerMove = (e: PointerEvent): void => {
    this.syncModifiers(e);
    if (e.altKey) this.altUsed = true;
    const { x, y } = this.local(e);
    const pointerType = pointerKind(e.pointerType);
    this.last = { x, y, pointerType };
    this.over = true;
    const g = this.gesture;

    if (!g) {
      // Hover. Touch has no hover, so it only reports moves while pressed.
      if (pointerType !== 'touch' && !this.suppressUntilAllUp) {
        this.emitPointer('move', x, y, pointerType, { pressed: false, dragged: false, clickCount: 0 });
      }
      return;
    }
    if (e.pointerId !== g.pointerId) return;

    const dx = x - g.lastX;
    const dy = y - g.lastY;
    g.lastX = x;
    g.lastY = y;

    if (g.kind === 'tool') {
      if (!g.dragged) g.dragged = Math.hypot(x - g.startX, y - g.startY) > thresholdsFor(e.pointerType).dragStart;
      this.emitPointer('move', x, y, pointerType, { pressed: true, dragged: g.dragged, clickCount: 0 });
      return;
    }

    const begin = !g.begun;
    g.begun = true;
    const intent = { dx, dy, startX: g.startX, startY: g.startY, begin };
    if (g.kind === 'orbit') this.handler.orbit(intent);
    else if (g.kind === 'pan') this.handler.pan(intent);
    else this.handler.zoom({ factor: Math.exp(-dy * ORBIT_ZOOM_DRAG_SPEED), x: g.startX, y: g.startY });
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.syncModifiers(e);
    const g = this.gesture;
    let toolReleased = false;
    if (g && e.pointerId === g.pointerId) {
      this.gesture = null;
      if (g.kind === 'tool') {
        toolReleased = true;
        const { x, y } = this.local(e);
        this.last = { x, y, pointerType: g.pointerType };
        // A captured pointer reports leaving only after the release.
        this.over = this.contains(x, y);
        this.emitPointer('up', x, y, g.pointerType, { pressed: false, dragged: g.dragged, clickCount: 0 });
      } else {
        this.handler.endViewGesture();
        // The view has moved under a still pointer: hover again, so the snap marker comes back.
        if (g.pointerType !== 'touch') this.refreshHover();
      }
    }
    this.releasePointer(e.pointerId);
    // The click may have changed what is under the pointer, as a push moves the face away.
    if (toolReleased) this.hoverAgain();
  };

  private onPointerLeave = (): void => {
    this.over = false;
  };

  private onPointerCancel = (e: PointerEvent): void => {
    if (this.gesture?.pointerId === e.pointerId) this.cancelGesture();
    this.releasePointer(e.pointerId);
  };

  private releasePointer(id: number): void {
    this.pointers.delete(id);
    if (this.pointers.size === 0) this.suppressUntilAllUp = false;
    try {
      this.target.releasePointerCapture(id);
    } catch {
      /* already released */
    }
  }

  private cancelGesture(): void {
    const g = this.gesture;
    if (!g) return;
    this.gesture = null;
    if (g.kind === 'tool') this.handler.action({ type: 'cancel' });
    else this.handler.endViewGesture();
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const { x, y } = this.local(e);
    let delta = e.deltaY;
    if (e.deltaMode === 1) delta *= 16;
    else if (e.deltaMode === 2) delta *= 100;
    const speed = e.ctrlKey ? PINCH_WHEEL_SPEED : WHEEL_SPEED; // ctrl+wheel is a trackpad pinch
    this.handler.zoom({ factor: Math.exp(-delta * speed), x, y });
  };

  /** Re-emits a hover move so previews refresh when only a modifier changed. */
  private refreshHover(): void {
    if (!this.last) return;
    const { x, y, pointerType } = this.last;
    const g = this.gesture;
    if (g && g.kind !== 'tool') return;
    this.emitPointer('move', x, y, pointerType, {
      pressed: g !== null,
      dragged: g?.dragged ?? false,
      clickCount: 0,
    });
  }

  // --------------------------------------------------------------- keyboard

  private onKeyDown = (e: KeyboardEvent): void => {
    const key = e.key;
    const modifierOnly = key === 'Shift' || key === 'Control' || key === 'Meta' || key === 'Alt';
    if (this.recording && !modifierOnly) {
      const record = this.recording;
      this.recording = null;
      this.tap.interrupt();
      e.preventDefault();
      e.stopPropagation();
      const combo = comboOf(e);
      record(combo.key === 'escape' && !combo.ctrl && !combo.shift && !combo.alt ? null : combo);
      return;
    }
    if (keyStaysLocal(describeTarget(e.target), key)) {
      this.tap.interrupt();
      return;
    }
    if (!e.repeat) this.tap.down(key, e.timeStamp, !e.shiftKey && !e.altKey && !this.recording);
    if (this.syncModifiers(e)) this.refreshHover();
    if (modifierOnly) return;
    if (this.handleKey(comboOf(e))) e.preventDefault();
  };

  /** Routes one key press; see `routeKeyPress`. Returns true when the key was used. */
  handleKey(combo: KeyCombo): boolean {
    const used = routeKeyPress(combo, this.keymap, this.handler);
    // A key can end an operation or change the model (Enter, Esc, Delete, undo) under a still pointer.
    if (used) this.hoverAgain();
    return used;
  }

  private onKeyUp = (e: KeyboardEvent): void => {
    const tapped = this.tap.up(e.key, e.timeStamp);
    const changed = this.syncModifiers(e);
    if (e.key === 'Alt') {
      // An Alt used with the pointer is not a tap on the menu bar; a lone Alt keeps its usual job.
      if (this.altUsed) e.preventDefault();
      this.altUsed = false;
    }
    if (tapped) {
      // A tap switches what holding Ctrl means to the tool at work; each tool takes the one it has.
      this.handler.action({ type: 'toggleCopy' });
      this.handler.action({ type: 'toggleFromCenter' });
    }
    // After the toggle, so that the preview shows it.
    if (changed || tapped) this.refreshHover();
  };

  private onBlur = (): void => {
    this.tap.interrupt();
    this.altUsed = false;
    this.modifiers.setHeld({ shift: false, ctrl: false, alt: false });
    this.cancelGesture();
    this.pointers.clear();
    this.suppressUntilAllUp = false;
  };
}

/**
 * Routes one key press: Enter and Backspace edit the measurements box; characters that start or
 * continue a value go to it; anything else is looked up in the keymap and runs its command. Returns
 * true when the key was used.
 */
export function routeKeyPress(
  combo: KeyCombo,
  keymap: Keymap,
  h: Pick<InputHandler, 'vcb' | 'vcbActive' | 'action' | 'command'>,
): boolean {
  const plain = !combo.ctrl && !combo.alt;
  if (combo.key === 'enter' && plain) {
    if (h.vcbActive()) h.vcb({ type: 'enter' });
    else h.action({ type: 'finish' });
    return true;
  }
  if (combo.key === 'backspace' && plain) {
    // Backspace edits a typed value; with nothing typed it erases like Delete.
    if (h.vcbActive()) h.vcb({ type: 'backspace' });
    else h.command('delete');
    return true;
  }
  if (combo.key.length === 1 && plain) {
    const route = routeKey(combo.key, h.vcbActive());
    if (route === 'vcb') {
      h.vcb({ type: 'char', char: combo.key });
      return true;
    }
    if (route === 'ignore') return true;
  }
  const command = keymap.lookup(combo) ?? lookupWhileHeld(combo, keymap);
  if (!command) return false;
  h.command(command);
  return true;
}

/**
 * The command of a named key (arrows, Esc, Delete) pressed while a modifier is held for the
 * running operation, when the combination has no command of its own: Shift (inference lock) is
 * ignored for any of them; Ctrl (copy) and Alt (place freely) only for the arrow-key locks, so
 * that Ctrl+Delete does not delete, and Alt+Left does not go back in the browser.
 */
function lookupWhileHeld(combo: KeyCombo, keymap: Keymap): CommandId | null {
  if (combo.key.length === 1) return null;
  const unshifted = combo.shift ? keymap.lookup({ ...combo, shift: false }) : null;
  if (unshifted || (!combo.ctrl && !combo.alt)) return unshifted;
  const bare = keymap.lookup({ ...combo, ctrl: false, alt: false, shift: false });
  return bare?.startsWith('lock') ? bare : null;
}

/** The key of a keyboard event as the keymap names it: lower-case character or key name, with modifiers (Meta counts as Ctrl). */
export function comboOf(e: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): KeyCombo {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
  // Shift on a character key gives another character (`%` for 5), so it is not a separate modifier
  // there, except for letters and Space where it is the only difference.
  const shiftMatters = e.key.length !== 1 || /[a-z ]/i.test(e.key);
  return {
    key,
    ...((e.ctrlKey || e.metaKey) && { ctrl: true }),
    ...(e.shiftKey && shiftMatters && { shift: true }),
    ...(e.altKey && { alt: true }),
  };
}

/** What `keyStaysLocal` needs to know about the element a key was pressed on. */
export interface KeyTarget {
  /** The element's tag name, in capitals. */
  tag: string;
  /** An input's type, else empty. */
  type: string;
  /** Text can be typed into it (`contenteditable`). */
  editable: boolean;
  inDialog: boolean;
  role: string | null;
  /** A link with a destination. */
  link: boolean;
  /** Inside a tree, tab list, list or menu, whose arrow keys move between its items. */
  composite: boolean;
}

const ACTIVATING_KEYS = new Set(['Enter', ' ']);
const MOVING_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' ']);
const ACTIVATED_ROLES = new Set(['button', 'checkbox', 'tab', 'option', 'menuitem', 'menuitemcheckbox', 'treeitem']);

/**
 * Whether a key belongs to the focused element, so that it is no shortcut. `key` is `KeyboardEvent.key`. Where a key
 * stays local the element acts on it: natively, or through its own handler (`ui/rovingFocus.ts`).
 */
export function keyStaysLocal(target: KeyTarget | null, key: string): boolean {
  if (!target) return false;
  if (target.inDialog || target.editable) return true; // keys in a modal dialog or in text are not shortcuts
  if (target.composite && MOVING_KEYS.has(key)) return true;
  const checkbox = target.tag === 'INPUT' && target.type === 'checkbox';
  if (!checkbox && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tag)) return true;
  const activates =
    checkbox ||
    target.tag === 'BUTTON' ||
    target.tag === 'SUMMARY' ||
    target.link ||
    ACTIVATED_ROLES.has(target.role ?? '');
  return activates && ACTIVATING_KEYS.has(key);
}

const COMPOSITES = '[role=tree], [role=tablist], [role=listbox], [role=menu], [role=menubar]';

function describeTarget(target: EventTarget | null): KeyTarget | null {
  if (!(target instanceof HTMLElement)) return null;
  return {
    tag: target.tagName,
    type: target instanceof HTMLInputElement ? target.type : '',
    editable: target.isContentEditable,
    inDialog: target.closest('dialog') !== null,
    role: target.getAttribute('role'),
    link: target.matches('a[href]'),
    // Also true of an item a redraw has just taken out: its old container is still around it.
    composite: target.closest(COMPOSITES) !== null,
  };
}
