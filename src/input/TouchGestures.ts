import { thresholdsFor } from './thresholds';

/**
 * Reads finger contacts on the viewport as gestures. Pure: no DOM, no timers. `InputManager` feeds it
 * contacts and turns its intents into tool pointer events, camera steps and actions; `tick` stands
 * in for a timer, for the long-press.
 *
 * - One finger, `aim` style: the finger hovers (`aim`), and lifting it is the click, where it lifted.
 *   Lifted outside the viewport, it clicks nothing.
 * - One finger, `drag` style (tools that drag across the model, and camera tools): a press, drag
 *   and release, as with a mouse.
 * - Two fingers: pan by their centre, zoom by their spread, and twist about the vertical axis once
 *   the turn passes `TWIST_START_RAD`. The view moves only after a finger has moved past the drag
 *   distance, so a tap does not nudge it.
 * - Three fingers: no view gesture (systems take three-finger swipes), only the tap.
 * - A quick tap with two fingers undoes, with three redoes.
 * - A second finger ends a single finger's work: an aim ends without a click, a drag is abandoned.
 *   After two or more fingers, nothing reaches the tool until every finger is up.
 */

export type TouchStyle = 'aim' | 'drag';

export interface ContactEvent {
  type: 'down' | 'move' | 'up' | 'cancel';
  /** The pointer id. */
  id: number;
  /** CSS px relative to the viewport's top-left corner. */
  x: number;
  y: number;
  /** ms, as `performance.now()`. */
  time: number;
  /** For `up`: whether the finger lifted inside the viewport. Taken as true when left out. */
  inside?: boolean;
  /** The contact is a pen that aims and lifts (a pen without hover), not a finger. */
  pen?: boolean;
}

interface At {
  x: number;
  y: number;
  time: number;
}

export type GestureIntent =
  /** The finger hovers here: a tool pointer move with nothing pressed. */
  | ({ type: 'aim' } & At)
  /** No finger aims any more: take the snap marker off the view. */
  | { type: 'aimEnd' }
  /** A click at the lift point: a press and a release there. */
  | ({ type: 'click'; clickCount: number } & At)
  | ({ type: 'press'; clickCount: number } & At)
  | ({ type: 'drag'; dragged: boolean } & At)
  | ({ type: 'release'; dragged: boolean } & At)
  /** Drop the drag in progress, and nothing else. */
  | { type: 'abandon' }
  /**
   * One step of a two-finger view gesture. `dx`/`dy` pan, `zoom` > 1 zooms in about `x`/`y`, `twist`
   * turns about the vertical axis (radians, clockwise on screen). `start*` is the fingers' centre when
   * the gesture began.
   */
  | {
      type: 'view';
      begin: boolean;
      dx: number;
      dy: number;
      zoom: number;
      twist: number;
      x: number;
      y: number;
      startX: number;
      startY: number;
    }
  | { type: 'viewEnd' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'longPress'; x: number; y: number };

/** The fingers of a tap all touch down within this long of the first (ms). */
export const TAP_SPREAD_MS = 150;
/** A tap is over this soon after the first finger touched down (ms). */
export const TAP_MAX_MS = 300;
/** A finger resting this long opens the context menu, where the tool has one (ms). */
export const LONG_PRESS_MS = 500;
/** A pen contact that follows a pen hover this soon drives the tool as a mouse does (ms). */
export const PEN_HOVER_MS = 1000;
/** In pen mode, touches are ignored while the pen is down and for this long after it lifts (ms). */
export const PALM_MS = 500;
/** A two-finger turn starts to twist the view only past this angle. */
export const TWIST_START_RAD = (10 * Math.PI) / 180;

const TOUCH = thresholdsFor('touch');

interface Contact {
  x: number;
  y: number;
  x0: number;
  y0: number;
}

interface Single {
  id: number;
  style: TouchStyle;
  /** A pen, not a finger. */
  pen: boolean;
  time: number;
  moved: boolean;
  /** The long-press fired: the rest of this touch does nothing. */
  done: boolean;
}

/** The two fingers' centre, spread and angle. */
interface Pair {
  cx: number;
  cy: number;
  dist: number;
  angle: number;
}

interface Multi {
  firstDown: number;
  lastDown: number;
  maxCount: number;
  /** A finger moved past the drag distance, or the touch was cancelled: no tap. */
  moved: boolean;
  viewEver: boolean;
  /** The current two-finger gesture: its start, its last emitted step, and the turn so far. */
  view: {
    active: boolean;
    start: Pair;
    last: Pair;
    lastAngle: number;
    turn: number;
    twisted: number;
  } | null;
}

export class TouchGestures {
  private readonly contacts = new Map<number, Contact>();
  private style: TouchStyle = 'aim';
  private menus = false;
  private penModeOn = false;
  /** Set by a choice of the person: the first pen contact then no longer turns pen mode on. */
  private penChosen = false;
  private penHoverAt = -Infinity;
  private penIsDown = false;
  private penUpAt = -Infinity;
  private single: Single | null = null;
  private multi: Multi | null = null;
  private lastClick = { time: -Infinity, x: 0, y: 0, count: 0 };

  /** How a single finger works for the active tool. Takes effect at the next touch. */
  setStyle(style: TouchStyle): void {
    this.style = style;
  }

  /**
   * Pen mode: the pen is the tool's pointer and fingers only move the view (one orbits, two pan, pinch
   * and twist), and a palm resting beside the pen is ignored. `chosen` marks the person's own choice,
   * which the first pen contact does not override.
   */
  setPenMode(on: boolean, chosen = true): void {
    this.penModeOn = on;
    this.penChosen = chosen;
  }

  get penMode(): boolean {
    return this.penModeOn;
  }

  /** A pen moved over the view without touching it. */
  penHover(time: number): void {
    this.penHoverAt = time;
  }

  /**
   * A pen touched down. It drives the tool as a mouse does when it hovered just before; otherwise
   * (a pen that gives no hover) it aims and lifts, as a finger does. The first pen contact turns pen
   * mode on, unless the person has chosen.
   */
  penContact(time: number): { style: 'mouse' | 'aim'; turnedOn: boolean } {
    const style = time - this.penHoverAt <= PEN_HOVER_MS ? 'mouse' : 'aim';
    this.penIsDown = true;
    const turnedOn = !this.penChosen && !this.penModeOn;
    if (turnedOn) this.penModeOn = true;
    return { style, turnedOn };
  }

  /** The pen lifted or was cancelled. */
  penLift(time: number): void {
    this.penIsDown = false;
    this.penUpAt = time;
  }

  /** In pen mode, a touch while the pen is down, or just after, is a palm. */
  private palm(time: number): boolean {
    return this.penModeOn && (this.penIsDown || time - this.penUpAt < PALM_MS);
  }

  /** Whether the active tool has a context menu, which a long-press opens. */
  setMenus(on: boolean): void {
    this.menus = on;
  }

  /** True while any finger is down. */
  get active(): boolean {
    return this.contacts.size > 0;
  }

  handle(e: ContactEvent): GestureIntent[] {
    switch (e.type) {
      case 'down':
        return this.down(e);
      case 'move':
        return this.move(e);
      case 'up':
        return this.up(e, false);
      case 'cancel':
        return this.up(e, true);
    }
  }

  /** Forgets every finger, as when the window loses the focus: ends what they were doing, clicking nothing. */
  reset(): GestureIntent[] {
    const out: GestureIntent[] = [];
    const s = this.single;
    if (s && !s.done) out.push(s.style === 'aim' ? { type: 'aimEnd' } : { type: 'abandon' });
    if (this.multi?.view?.active) out.push({ type: 'viewEnd' });
    this.contacts.clear();
    this.single = null;
    this.multi = null;
    return out;
  }

  /** Call while a finger rests: gives the long-press once it is due. */
  tick(time: number): GestureIntent[] {
    const s = this.single;
    // In pen mode a finger only moves the view: no menu.
    if (!s || s.done || s.moved || !this.menus || (this.penModeOn && !s.pen) || time - s.time < LONG_PRESS_MS)
      return [];
    const c = this.contacts.get(s.id);
    if (!c) return [];
    s.done = true;
    return [s.style === 'aim' ? { type: 'aimEnd' } : { type: 'abandon' }, { type: 'longPress', x: c.x, y: c.y }];
  }

  // ------------------------------------------------------------------ events

  private down(e: ContactEvent): GestureIntent[] {
    const pen = e.pen === true;
    if (!pen && this.palm(e.time)) return []; // never tracked: its moves and lift are ignored too
    this.contacts.set(e.id, { x: e.x, y: e.y, x0: e.x, y0: e.y });
    if (this.contacts.size === 1) {
      // A finger in pen mode drags (the app turns that into an orbit); a pen goes by the tool.
      const style = !pen && this.penModeOn ? 'drag' : this.style;
      this.single = { id: e.id, style, pen, time: e.time, moved: false, done: false };
      if (style === 'aim') return [{ type: 'aim', x: e.x, y: e.y, time: e.time }];
      return [{ type: 'press', x: e.x, y: e.y, time: e.time, clickCount: this.countClick(e) }];
    }

    const out: GestureIntent[] = [];
    const s = this.single;
    if (s) {
      // A second finger ends what the first was doing.
      this.single = null;
      if (!s.done) out.push(s.style === 'aim' ? { type: 'aimEnd' } : { type: 'abandon' });
      this.multi = {
        firstDown: s.time,
        lastDown: e.time,
        maxCount: 2,
        moved: s.moved,
        viewEver: false,
        view: null,
      };
    }
    const m = this.multi;
    if (!m) return out;
    m.lastDown = e.time;
    m.maxCount = Math.max(m.maxCount, this.contacts.size);
    this.restartView(out);
    return out;
  }

  private move(e: ContactEvent): GestureIntent[] {
    const c = this.contacts.get(e.id);
    if (!c) return [];
    c.x = e.x;
    c.y = e.y;
    const far = Math.hypot(e.x - c.x0, e.y - c.y0) > TOUCH.dragStart;

    const s = this.single;
    if (s) {
      if (far) s.moved = true;
      if (s.done) return [];
      if (s.style === 'aim') return [{ type: 'aim', x: e.x, y: e.y, time: e.time }];
      return [{ type: 'drag', x: e.x, y: e.y, time: e.time, dragged: s.moved }];
    }

    const m = this.multi;
    if (!m) return [];
    if (far) m.moved = true;
    return this.viewStep(m, far);
  }

  private up(e: ContactEvent, cancelled: boolean): GestureIntent[] {
    const c = this.contacts.get(e.id);
    if (!c) return [];
    this.contacts.delete(e.id);
    const out: GestureIntent[] = [];

    const s = this.single;
    if (s) {
      this.single = null;
      if (s.done) return out;
      if (s.style === 'drag') {
        out.push(cancelled ? { type: 'abandon' } : { type: 'release', x: e.x, y: e.y, time: e.time, dragged: s.moved });
        return out;
      }
      if (!cancelled && e.inside !== false) {
        out.push({ type: 'click', x: e.x, y: e.y, time: e.time, clickCount: this.countClick(e) });
      }
      out.push({ type: 'aimEnd' });
      return out;
    }

    const m = this.multi;
    if (!m) return out;
    if (cancelled) m.moved = true;
    this.restartView(out);
    if (this.contacts.size > 0) return out;

    this.multi = null;
    const tap =
      !m.moved && !m.viewEver && m.lastDown - m.firstDown <= TAP_SPREAD_MS && e.time - m.firstDown <= TAP_MAX_MS;
    if (tap && m.maxCount === 2) out.push({ type: 'undo' });
    else if (tap && m.maxCount === 3) out.push({ type: 'redo' });
    return out;
  }

  // ---------------------------------------------------------------- helpers

  /** Counts this click as the next of a double or triple click, or as a first one. */
  private countClick(e: ContactEvent): number {
    const last = this.lastClick;
    const repeat =
      e.time - last.time <= TOUCH.doubleClickMs && Math.hypot(e.x - last.x, e.y - last.y) <= TOUCH.doubleClickDist;
    const count = repeat ? last.count + 1 : 1;
    this.lastClick = { time: e.time, x: e.x, y: e.y, count };
    return count;
  }

  /** The number of fingers changed: end the view gesture, and start a new one if two are down. */
  private restartView(out: GestureIntent[]): void {
    const m = this.multi;
    if (!m) return;
    if (m.view?.active) out.push({ type: 'viewEnd' });
    const pair = this.pair();
    m.view = pair ? { active: false, start: pair, last: pair, lastAngle: pair.angle, turn: 0, twisted: 0 } : null;
  }

  private viewStep(m: Multi, far: boolean): GestureIntent[] {
    const v = m.view;
    const now = this.pair();
    if (!v || !now) return [];

    // The turn is added up step by step, so it does not jump where the angle wraps round.
    v.turn += wrap(now.angle - v.lastAngle);
    v.lastAngle = now.angle;
    const twisting = Math.abs(v.turn) > TWIST_START_RAD;

    const begin = !v.active;
    if (begin) {
      const spread = Math.abs(now.dist - v.start.dist) > TOUCH.dragStart;
      if (!far && !spread && !twisting) return [];
      v.active = true;
      m.viewEver = true;
    }
    // Only the turn past the threshold twists, so the view does not jump when it starts.
    const twistNow = twisting ? v.turn - Math.sign(v.turn) * TWIST_START_RAD : 0;
    const twist = twistNow - v.twisted;
    v.twisted = twistNow;

    const last = v.last;
    v.last = now;
    return [
      {
        type: 'view',
        begin,
        dx: now.cx - last.cx,
        dy: now.cy - last.cy,
        zoom: last.dist > 0 ? now.dist / last.dist : 1,
        twist,
        x: now.cx,
        y: now.cy,
        startX: v.start.cx,
        startY: v.start.cy,
      },
    ];
  }

  /** The two fingers' centre, spread and angle, or null unless exactly two are down. */
  private pair(): Pair | null {
    if (this.contacts.size !== 2) return null;
    const [a, b] = [...this.contacts.values()] as [Contact, Contact];
    return {
      cx: (a.x + b.x) / 2,
      cy: (a.y + b.y) / 2,
      dist: Math.hypot(b.x - a.x, b.y - a.y),
      angle: Math.atan2(b.y - a.y, b.x - a.x),
    };
  }
}

/** An angle brought into -π…π. */
function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
