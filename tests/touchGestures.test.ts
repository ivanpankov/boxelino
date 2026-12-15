import { describe, expect, it } from 'vitest';
import {
  type ContactEvent,
  type GestureIntent,
  LONG_PRESS_MS,
  PALM_MS,
  PEN_HOVER_MS,
  TouchGestures,
} from '../src/input/TouchGestures';

type Kind = ContactEvent['type'];

/** Feeds contacts to a recognizer and keeps every intent it gives. */
function rig(style: 'aim' | 'drag' = 'aim') {
  const g = new TouchGestures();
  g.setStyle(style);
  const out: GestureIntent[] = [];
  const send = (type: Kind, id: number, x: number, y: number, time: number, inside?: boolean) => {
    const got = g.handle({ type, id, x, y, time, inside });
    out.push(...got);
    return got;
  };
  return { g, out, send, types: () => out.map((i) => i.type) };
}

/** Two fingers `d` px either side of (cx, cy), at `angle` radians. */
function pairAt(cx: number, cy: number, d: number, angle = 0) {
  const ox = Math.cos(angle) * d;
  const oy = Math.sin(angle) * d;
  return [
    { x: cx - ox, y: cy - oy },
    { x: cx + ox, y: cy + oy },
  ] as const;
}

const views = (out: GestureIntent[]) =>
  out.filter((i): i is Extract<GestureIntent, { type: 'view' }> => i.type === 'view');

describe('one finger aims and lifting clicks', () => {
  it('sends hover moves, then one click at the lift point', () => {
    const { out, send } = rig();
    send('down', 1, 100, 100, 0);
    send('move', 1, 140, 120, 50);
    send('move', 1, 180, 150, 100);
    send('up', 1, 182, 151, 150);
    expect(out).toEqual([
      { type: 'aim', x: 100, y: 100, time: 0 },
      { type: 'aim', x: 140, y: 120, time: 50 },
      { type: 'aim', x: 180, y: 150, time: 100 },
      { type: 'click', x: 182, y: 151, time: 150, clickCount: 1 },
      { type: 'aimEnd' },
    ]);
  });

  it('counts two lifts close together as a double click, and a third as a triple', () => {
    const { out, send } = rig();
    for (const [i, t] of [0, 200, 400].entries()) {
      send('down', i + 1, 100, 100, t);
      send('up', i + 1, 102, 101, t + 80);
    }
    expect(out.filter((i) => i.type === 'click').map((i) => (i as { clickCount: number }).clickCount)).toEqual([
      1, 2, 3,
    ]);
  });

  it('starts a new count when the lifts are far apart in time or place', () => {
    const { out, send } = rig();
    send('down', 1, 100, 100, 0);
    send('up', 1, 100, 100, 50);
    send('down', 2, 100, 100, 1000);
    send('up', 2, 100, 100, 1050);
    send('down', 3, 300, 300, 1200);
    send('up', 3, 300, 300, 1250);
    expect(out.filter((i) => i.type === 'click').map((i) => (i as { clickCount: number }).clickCount)).toEqual([
      1, 1, 1,
    ]);
  });

  it('clicks nothing when the finger lifts outside the viewport', () => {
    const { types, send } = rig();
    send('down', 1, 100, 100, 0);
    send('move', 1, -20, 100, 50);
    send('up', 1, -20, 100, 100, false);
    expect(types()).toEqual(['aim', 'aim', 'aimEnd']);
  });

  it('clicks nothing when the system cancels the touch', () => {
    const { types, send } = rig();
    send('down', 1, 100, 100, 0);
    send('cancel', 1, 100, 100, 50);
    expect(types()).toEqual(['aim', 'aimEnd']);
  });
});

describe('one finger in a drag tool', () => {
  it('gives a press, a drag and a release', () => {
    const { out, send } = rig('drag');
    send('down', 1, 100, 100, 0);
    send('move', 1, 105, 100, 20);
    send('move', 1, 160, 100, 40);
    send('up', 1, 160, 100, 60);
    expect(out).toEqual([
      { type: 'press', x: 100, y: 100, time: 0, clickCount: 1 },
      { type: 'drag', x: 105, y: 100, time: 20, dragged: false },
      { type: 'drag', x: 160, y: 100, time: 40, dragged: true },
      { type: 'release', x: 160, y: 100, time: 60, dragged: true },
    ]);
  });

  it('takes the style at the touch, not later', () => {
    const { g, types, send } = rig('drag');
    send('down', 1, 100, 100, 0);
    g.setStyle('aim');
    send('up', 1, 100, 100, 50);
    expect(types()).toEqual(['press', 'release']);
  });
});

describe('two fingers move the view', () => {
  it('pans by their centre without zooming', () => {
    const { out, send } = rig();
    const [a, b] = pairAt(200, 200, 50);
    send('down', 1, a.x, a.y, 0);
    send('down', 2, b.x, b.y, 10);
    send('move', 1, a.x + 30, a.y + 20, 50);
    send('move', 2, b.x + 30, b.y + 20, 60);
    const v = views(out);
    expect(v).toHaveLength(2);
    expect(v[0]!.begin).toBe(true);
    expect(v[1]!.begin).toBe(false);
    const dx = v.reduce((s, i) => s + i.dx, 0);
    const dy = v.reduce((s, i) => s + i.dy, 0);
    expect(dx).toBeCloseTo(30);
    expect(dy).toBeCloseTo(20);
    expect(v[0]!.startX).toBeCloseTo(200);
    expect(v[0]!.startY).toBeCloseTo(200);
  });

  it('zooms in about the centre when the fingers spread', () => {
    const { out, send } = rig();
    const [a, b] = pairAt(300, 200, 40);
    send('down', 1, a.x, a.y, 0);
    send('down', 2, b.x, b.y, 10);
    const [a2, b2] = pairAt(300, 200, 80);
    send('move', 1, a2.x, a2.y, 50);
    send('move', 2, b2.x, b2.y, 60);
    const v = views(out);
    const zoom = v.reduce((p, i) => p * i.zoom, 1);
    expect(zoom).toBeCloseTo(2);
    expect(v.at(-1)!.x).toBeCloseTo(300);
    expect(v.at(-1)!.y).toBeCloseTo(200);
  });

  it('does not jump when a third finger joins and leaves', () => {
    const { out, send } = rig();
    send('down', 1, 100, 200, 0);
    send('down', 2, 200, 200, 10);
    send('move', 2, 240, 200, 50); // spread: the gesture begins
    send('down', 3, 400, 400, 100);
    const ended = out.length;
    send('move', 3, 500, 500, 150); // three fingers: no view
    send('move', 1, 60, 200, 160);
    expect(out.slice(ended).filter((i) => i.type === 'view')).toEqual([]);
    send('up', 3, 500, 500, 200);
    send('move', 1, 58, 200, 250);
    const after = views(out.slice(ended));
    expect(after).toHaveLength(1);
    expect(after[0]!.begin).toBe(true);
    // The step is from where the fingers were when the third left, not from where they first were.
    expect(Math.abs(after[0]!.dx)).toBeLessThan(2);
    expect(after[0]!.zoom).toBeCloseTo((240 - 58) / (240 - 60));
    expect(out).toContainEqual({ type: 'viewEnd' });
  });

  it('twists by a turn past 10°, but not by a pinch that wobbles 5°', () => {
    const turn = (deg: number, spreadTo: number) => {
      const { out, send } = rig();
      const [a, b] = pairAt(300, 300, 60);
      send('down', 1, a.x, a.y, 0);
      send('down', 2, b.x, b.y, 10);
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        const [a2, b2] = pairAt(300, 300, 60 + ((spreadTo - 60) * i) / steps, ((deg * Math.PI) / 180) * (i / steps));
        send('move', 1, a2.x, a2.y, 20 + i * 20);
        send('move', 2, b2.x, b2.y, 30 + i * 20);
      }
      return views(out).reduce((s, v) => s + v.twist, 0);
    };
    expect(turn(30, 60)).toBeCloseTo((20 * Math.PI) / 180, 5);
    expect(turn(-30, 60)).toBeCloseTo((-20 * Math.PI) / 180, 5);
    expect(turn(5, 120)).toBe(0);
  });
});

describe('a second finger ends a single finger', () => {
  it('ends an aim with no click', () => {
    const { types, send } = rig();
    send('down', 1, 100, 100, 0);
    send('move', 1, 150, 100, 400);
    send('down', 2, 300, 100, 500);
    send('move', 2, 340, 100, 550);
    send('up', 1, 150, 100, 600);
    send('up', 2, 340, 100, 650);
    expect(types()).not.toContain('click');
    expect(types().slice(0, 3)).toEqual(['aim', 'aim', 'aimEnd']);
  });

  it('abandons a drag', () => {
    const { types, send } = rig('drag');
    send('down', 1, 100, 100, 0);
    send('move', 1, 150, 100, 40);
    send('down', 2, 300, 100, 60);
    expect(types()).toEqual(['press', 'drag', 'abandon']);
  });

  it('lets nothing reach the tool until every finger is up', () => {
    const { types, send } = rig();
    send('down', 1, 100, 100, 0);
    send('down', 2, 200, 100, 10);
    send('up', 2, 200, 100, 500);
    const before = types().length;
    send('move', 1, 160, 100, 550);
    send('up', 1, 160, 100, 600);
    expect(types().slice(before)).toEqual([]);
    send('down', 3, 100, 100, 1000);
    expect(types().at(-1)).toBe('aim');
  });
});

describe('reset', () => {
  it('ends an aim, a drag or a view gesture without a click, and starts afresh', () => {
    const aim = rig();
    aim.send('down', 1, 100, 100, 0);
    expect(aim.g.reset()).toEqual([{ type: 'aimEnd' }]);
    expect(aim.g.active).toBe(false);

    const drag = rig('drag');
    drag.send('down', 1, 100, 100, 0);
    expect(drag.g.reset()).toEqual([{ type: 'abandon' }]);

    const view = rig();
    view.send('down', 1, 100, 100, 0);
    view.send('down', 2, 200, 100, 10);
    view.send('move', 2, 260, 100, 50);
    expect(view.g.reset()).toEqual([{ type: 'viewEnd' }]);
    view.send('up', 1, 100, 100, 100); // a finger the reset forgot gives nothing
    expect(view.g.reset()).toEqual([]);
  });
});

describe('taps and long-press', () => {
  const tap = (fingers: number, { spread = 20, length = 120, move = 0 } = {}) => {
    const { types, send } = rig();
    for (let i = 0; i < fingers; i++) send('down', i + 1, 100 + i * 60, 100, (i * spread) / Math.max(1, fingers - 1));
    if (move) send('move', 1, 100 + move, 100, length / 2);
    for (let i = 0; i < fingers; i++) send('up', i + 1, 100 + i * 60 + (i === 0 ? move : 0), 100, length);
    return types();
  };

  it('undoes on a quick two-finger tap and redoes on a three-finger one', () => {
    expect(tap(2)).toContain('undo');
    expect(tap(3)).toContain('redo');
    expect(tap(2)).not.toContain('click');
  });

  it('does nothing for a slow tap, fingers far apart in time, a moved finger, or four fingers', () => {
    for (const t of [tap(2, { length: 400 }), tap(2, { spread: 200, length: 260 }), tap(2, { move: 30 }), tap(4)]) {
      expect(t).not.toContain('undo');
      expect(t).not.toContain('redo');
    }
  });

  it('does not undo after a quick pinch', () => {
    const { types, send } = rig();
    send('down', 1, 100, 100, 0);
    send('down', 2, 160, 100, 10);
    send('move', 2, 200, 100, 60);
    send('up', 1, 100, 100, 100);
    send('up', 2, 200, 100, 120);
    expect(types()).toContain('view');
    expect(types()).not.toContain('undo');
  });

  it('long-presses only where the tool has a menu, once, with no click after', () => {
    const { g, out, types, send } = rig('drag');
    send('down', 1, 100, 100, 0);
    expect(g.tick(LONG_PRESS_MS)).toEqual([]); // no menu
    send('up', 1, 100, 100, LONG_PRESS_MS + 10);

    g.setMenus(true);
    const start = out.length;
    send('down', 2, 100, 100, 2000);
    expect(g.tick(2000 + LONG_PRESS_MS - 1)).toEqual([]);
    expect(g.tick(2000 + LONG_PRESS_MS)).toEqual([{ type: 'abandon' }, { type: 'longPress', x: 100, y: 100 }]);
    expect(g.tick(2000 + LONG_PRESS_MS + 100)).toEqual([]);
    send('up', 2, 100, 100, 2700);
    expect(types().slice(start)).toEqual(['press']);
  });

  it('does not long-press a finger that has moved', () => {
    const { g, send } = rig('drag');
    g.setMenus(true);
    send('down', 1, 100, 100, 0);
    send('move', 1, 130, 100, 100);
    send('move', 1, 100, 100, 200);
    expect(g.tick(LONG_PRESS_MS + 50)).toEqual([]);
  });
});

describe('pen', () => {
  it('drives the tool as a mouse does after a hover, and aims and lifts without one', () => {
    const { g } = rig();
    expect(g.penContact(5000).style).toBe('aim'); // no hover: a pen that gives none
    g.penLift(5100);
    g.penHover(6000);
    expect(g.penContact(6000 + PEN_HOVER_MS).style).toBe('mouse');
    g.penLift(7100);
    expect(g.penContact(7100 + PEN_HOVER_MS + 1).style).toBe('aim'); // the hover is stale
  });

  it('turns pen mode on at the first pen contact, but not after the person chose', () => {
    const auto = rig().g;
    expect(auto.penMode).toBe(false);
    expect(auto.penContact(0).turnedOn).toBe(true);
    expect(auto.penMode).toBe(true);
    expect(auto.penContact(10).turnedOn).toBe(false);

    const off = rig().g;
    off.setPenMode(false); // the toggle
    expect(off.penContact(0).turnedOn).toBe(false);
    expect(off.penMode).toBe(false);
  });

  it('lets a finger drag in pen mode, which the app turns into an orbit, whatever the tool', () => {
    const { g, out, send } = rig('aim');
    g.setPenMode(true);
    send('down', 1, 100, 100, 0);
    send('move', 1, 160, 100, 50);
    send('up', 1, 160, 100, 100);
    expect(out.map((i) => i.type)).toEqual(['press', 'drag', 'release']);
  });

  it('ignores touches while the pen is down and for a moment after, in pen mode only', () => {
    const { g, out, send } = rig('aim');
    g.setPenMode(true);
    g.penContact(1000);
    send('down', 7, 300, 300, 1100); // a palm
    send('move', 7, 310, 300, 1150);
    send('up', 7, 310, 300, 1200);
    g.penLift(1300);
    send('down', 8, 300, 300, 1300 + PALM_MS - 1);
    send('up', 8, 300, 300, 1300 + PALM_MS + 50);
    expect(out).toEqual([]);
    send('down', 9, 100, 100, 1300 + PALM_MS);
    expect(out.map((i) => i.type)).toEqual(['press']);

    const off = rig('aim');
    off.g.penContact(0); // pen mode is off: the person did not turn it on
    off.g.setPenMode(false);
    off.send('down', 1, 100, 100, 10);
    expect(off.types()).toEqual(['aim']);
  });

  it('lets a pen contact through while it is down, as an aim of its own', () => {
    const g = new TouchGestures();
    g.setPenMode(true);
    g.penContact(0);
    const got = g.handle({ type: 'down', id: 1, x: 50, y: 60, time: 10, pen: true });
    expect(got).toEqual([{ type: 'aim', x: 50, y: 60, time: 10 }]);
    expect(g.handle({ type: 'up', id: 1, x: 52, y: 61, time: 80, pen: true }).map((i) => i.type)).toEqual([
      'click',
      'aimEnd',
    ]);
  });

  it('gives a finger no long-press menu in pen mode', () => {
    const { g, send } = rig('drag');
    g.setMenus(true);
    g.setPenMode(true);
    send('down', 1, 100, 100, 0);
    expect(g.tick(LONG_PRESS_MS + 10)).toEqual([]);
  });
});
