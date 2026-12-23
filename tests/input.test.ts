import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ModifierTracker } from '../src/input/ModifierTracker';
import { thresholdsFor } from '../src/input/thresholds';
import { routeKey } from '../src/input/vcbKeys';
import { type CommandId, type KeyCombo, Keymap, comboLabel, commandsFor } from '../src/input/Keymap';
import { type KeyTarget, comboOf, keyStaysLocal, routeKeyPress, textFieldShortcut } from '../src/input/InputManager';
import type { ToolAction, VcbKey } from '../src/input/types';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';
import { createTools } from '../src/tools/catalog';
import { ToolManager } from '../src/tools/ToolManager';
import { P, World } from './helpers';
import type { Vector3 } from 'three';
import type { Tool } from '../src/tools/Tool';
import { ArcTool } from '../src/tools/ArcTool';
import { CircleTool } from '../src/tools/CircleTool';
import { DimensionTool } from '../src/tools/DimensionTool';
import { LineTool } from '../src/tools/LineTool';
import { MoveTool } from '../src/tools/MoveTool';
import { OffsetTool } from '../src/tools/OffsetTool';
import { PolygonTool } from '../src/tools/PolygonTool';
import { ProtractorTool } from '../src/tools/ProtractorTool';
import { RectangleTool } from '../src/tools/RectangleTool';
import { RotateTool } from '../src/tools/RotateTool';
import { TextTool } from '../src/tools/TextTool';

describe('ModifierTracker', () => {
  const keys = (shift: boolean, ctrl: boolean, alt = false) => ({ shift, ctrl, alt });

  it('has everything off by default', () => {
    expect(Object.values(new ModifierTracker().state).every((v) => v === false)).toBe(true);
  });

  it('maps held keys to semantic flags', () => {
    const t = new ModifierTracker();
    t.setHeld(keys(false, true));
    expect(t.state).toMatchObject({ copy: true, fromCenter: true, selectAdd: true, selectToggle: false });
    t.setHeld(keys(true, false));
    expect(t.state).toMatchObject({ uniform: true, lockInference: true, selectToggle: true, copy: false });
    t.setHeld(keys(true, true));
    expect(t.state).toMatchObject({ selectSubtract: true, selectAdd: false, selectToggle: false });
  });

  it('turns snapping off while Alt is held, with Paint Bucket’s sample still on', () => {
    const t = new ModifierTracker();
    t.setHeld(keys(false, false, true));
    expect(t.state).toMatchObject({ noSnap: true, sample: true, lockInference: false });
    t.setHeld(keys(true, false, true)); // Shift with it locks nothing more: the flags are independent
    expect(t.state).toMatchObject({ noSnap: true, lockInference: true });
    t.setHeld(keys(true, false, false));
    expect(t.state.noSnap).toBe(false);
    t.setOverride('noSnap', true); // an on-screen button
    expect(t.state.noSnap).toBe(true);
  });

  it('reports whether the held keys changed', () => {
    const t = new ModifierTracker();
    expect(t.setHeld(keys(true, false))).toBe(true);
    expect(t.setHeld(keys(true, false))).toBe(false);
  });

  it('sets Align’s flip while Shift is held, and an override can set it', () => {
    const t = new ModifierTracker();
    t.setHeld(keys(true, false));
    expect(t.state.flip).toBe(true);
    t.setHeld(keys(false, true));
    expect(t.state.flip).toBe(false);
    t.setOverride('flip', true);
    expect(t.state.flip).toBe(true);
    t.setOverride('flip', null);
    expect(t.state.flip).toBe(false);
  });

  it('lets overrides win over the keyboard (v2 on-screen buttons)', () => {
    const t = new ModifierTracker();
    t.setOverride('copy', true);
    expect(t.state.copy).toBe(true);
    t.setHeld(keys(false, false));
    expect(t.state.copy).toBe(true);
    t.setOverride('copy', null);
    expect(t.state.copy).toBe(false);
  });
});

describe('thresholds', () => {
  it('grow from mouse to pen to touch', () => {
    const [m, p, t] = ['mouse', 'pen', 'touch'].map(thresholdsFor) as [
      ReturnType<typeof thresholdsFor>,
      ReturnType<typeof thresholdsFor>,
      ReturnType<typeof thresholdsFor>,
    ];
    expect(m.pickRadius).toBe(6);
    expect(p.pickRadius).toBe(12);
    expect(t.pickRadius).toBe(20);
    expect(m.dragStart).toBeLessThan(p.dragStart);
    expect(p.dragStart).toBeLessThan(t.dragStart);
  });

  it('treats unknown pointer types as a mouse', () => {
    expect(thresholdsFor('')).toEqual(thresholdsFor('mouse'));
  });
});

/** InputManager is the only place that reads raw DOM input. */
describe('measurements box keys', () => {
  it('starts a value with digits and value characters, and leaves letters to shortcuts', () => {
    for (const key of ['1', '.', ',', '-', '+', '/', '[']) expect(routeKey(key, false)).toBe('vcb');
    for (const key of ['l', 'm', 'x', ':', ' ']) expect(routeKey(key, false)).toBe('shortcut');
  });

  it('continues a value with units, s, x, r, degrees and the slope colon', () => {
    for (const key of ['m', 's', 'x', 'r', '°', ':', ']']) expect(routeKey(key, true)).toBe('vcb');
  });

  it('ignores Space while a value is being typed, so the tool and the text stay', () => {
    expect(routeKey(' ', true)).toBe('ignore');
  });
});

describe('keys a focused control uses', () => {
  const target = (over: Partial<KeyTarget> = {}): KeyTarget => ({
    tag: 'DIV',
    type: '',
    editable: false,
    inDialog: false,
    role: null,
    link: false,
    composite: false,
    ...over,
  });
  const local = (t: KeyTarget | null, keys: string[]) => keys.filter((key) => keyStaysLocal(t, key));
  const KEYS = [' ', 'Enter', 'ArrowRight', 'ArrowUp', 'Home', 'End', 'Escape', 'l', '5', 'Delete', 'Backspace', 'Tab'];

  it('keeps nothing for the page itself, or for no element', () => {
    expect(local(null, KEYS)).toEqual([]);
    expect(local(target({ tag: 'BODY' }), KEYS)).toEqual([]);
  });

  it('keeps Space and Enter on a button, and leaves every other key a shortcut (Space on a focused button)', () => {
    for (const t of [
      target({ tag: 'BUTTON' }),
      target({ tag: 'INPUT', type: 'checkbox' }),
      target({ tag: 'A', link: true }),
      target({ tag: 'SUMMARY' }),
      target({ role: 'button' }),
    ])
      expect(local(t, KEYS), `${t.tag} ${t.role}`).toEqual([' ', 'Enter']);
  });

  it('keeps the arrows, Home, End, Space and Enter in a tree, tab list, list or menu (Arrows during a line)', () => {
    for (const role of ['treeitem', 'tab', 'option', 'menuitem'])
      expect(local(target({ role, composite: true }), KEYS), role).toEqual([
        ' ',
        'Enter',
        'ArrowRight',
        'ArrowUp',
        'Home',
        'End',
      ]);
    // A row's own button inside the tree too: an arrow there must not lock an axis.
    expect(keyStaysLocal(target({ tag: 'BUTTON', composite: true }), 'ArrowRight')).toBe(true);
    // A letter in a tree still switches tool, and Escape still cancels it.
    expect(local(target({ role: 'treeitem', composite: true }), ['l', 'Escape'])).toEqual([]);
    expect(local(target({ tag: 'BUTTON' }), ['Escape'])).toEqual([]);
  });

  it('keeps every key in text fields, lists to choose from, editable text and dialogs (Typing a name)', () => {
    for (const t of [
      target({ tag: 'INPUT', type: 'text' }),
      target({ tag: 'INPUT', type: 'range' }),
      target({ tag: 'TEXTAREA' }),
      target({ tag: 'SELECT' }),
      target({ editable: true }),
      target({ tag: 'BUTTON', inDialog: true }),
    ])
      expect(local(t, KEYS), `${t.tag} ${t.type}`).toEqual(KEYS);
  });
});

describe('shortcuts that work in a text field', () => {
  const keymap = new Keymap(commandsFor(Object.values(createTools()).flat()));
  const field: KeyTarget = {
    tag: 'TEXTAREA',
    type: '',
    editable: false,
    inDialog: false,
    role: null,
    link: false,
    composite: false,
  };

  it('runs Ctrl+K, the assistant, from a text field, so the browser does not take it for its address bar', () => {
    expect(textFieldShortcut({ key: 'k', ctrl: true }, keymap, field)).toBe('toggleAssistant');
    expect(textFieldShortcut({ key: 'k', ctrl: true }, keymap, { ...field, tag: 'INPUT', type: 'text' })).toBe(
      'toggleAssistant',
    );
  });

  it('follows a remapped key', () => {
    const remapped = new Keymap(commandsFor(Object.values(createTools()).flat()));
    remapped.clear('toggleAssistant');
    remapped.assign('toggleAssistant', { key: 'j', ctrl: true });
    expect(textFieldShortcut({ key: 'j', ctrl: true }, remapped, field)).toBe('toggleAssistant');
    expect(textFieldShortcut({ key: 'k', ctrl: true }, remapped, field)).toBeNull();
  });

  it('leaves every other key to the field: editing keys, letters, other commands', () => {
    for (const combo of [
      { key: 'z', ctrl: true },
      { key: 'a', ctrl: true },
      { key: 'c', ctrl: true },
      { key: 'k' },
      { key: 'l' },
      { key: 's', ctrl: true },
    ])
      expect(textFieldShortcut(combo, keymap, field), JSON.stringify(combo)).toBeNull();
  });

  it('leaves Ctrl+K to a modal dialog', () => {
    expect(textFieldShortcut({ key: 'k', ctrl: true }, keymap, { ...field, inDialog: true })).toBeNull();
    expect(textFieldShortcut({ key: 'k', ctrl: true }, keymap, null)).toBeNull();
  });
});

describe('input boundary', () => {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (full.endsWith('.ts')) files.push(full);
    }
  };
  walk(join(import.meta.dirname, '../src'));

  /**
   * Files that may listen to pointer events: the viewport's InputManager, the view cube, which is
   * interface chrome with its own drag, the menu bar, which closes itself on Escape or a press
   * outside, the assistant pane, which has its own width handle and sends on Enter in its
   * text box, the dock's width handle, the Outliner, which drags its rows and cancels that drag
   * on Escape, and the roving-focus helper, through which the Outliner, scene tabs, Materials list
   * and menus move between their items with the arrow keys, and the update dialog, whose download
   * box (not modal, so the browser does not close it on Escape) puts itself away on Escape, and the keypad, which opens on a touch of the measurements box and closes
   * on Escape or a press elsewhere.
   */
  const allowed = [
    'InputManager.ts',
    'ViewCube.ts',
    'MenuBar.ts',
    'AssistantPane.ts',
    'DockResize.ts',
    'OutlinerPanel.ts',
    'rovingFocus.ts',
    'UpdateDialog.ts',
    'Keypad.ts',
    'PanelSheet.ts',
    'ContextMenu.ts',
  ];
  const offenders = (pattern: RegExp, allowPointerFiles: boolean): string[] =>
    files
      .filter((f) => !(allowPointerFiles && allowed.some((a) => f.endsWith(a))))
      .filter((f) => pattern.test(readFileSync(f, 'utf8')));

  it('has no mouse* or touch* listeners anywhere', () => {
    expect(offenders(/['"](mouse|touch)(down|up|move|enter|leave|over|out|start|end|cancel)['"]/, false)).toEqual([]);
  });

  it('listens to pointer, wheel and key events only inside InputManager (and the view cube, menu bar, assistant pane and dock handle)', () => {
    expect(offenders(/['"](pointer\w+|wheel|keydown|keyup)['"]/, true)).toEqual([]);
  });
});

describe('keymap', () => {
  const tools = createTools();
  const all = Object.values(tools).flat();
  /** Types keys through the same routing InputManager uses, recording what they did. */
  function typist(keymap: Keymap) {
    const log: string[] = [];
    let vcb = '';
    const handler = {
      vcb: (k: VcbKey) => {
        if (k.type === 'char') vcb += k.char;
        log.push(`vcb:${k.type === 'char' ? k.char : k.type}`);
      },
      vcbActive: () => vcb.length > 0,
      action: (a: ToolAction) => void log.push(`action:${a.type}`),
      command: (id: CommandId) => void log.push(id),
    };
    const press = (combo: KeyCombo) => {
      const used = routeKeyPress(combo, keymap, handler);
      return { used, did: log.splice(0) };
    };
    return { press, clear: () => (vcb = '') };
  }

  it('starts with the documented keys for every tool and action', () => {
    const keymap = new Keymap(commandsFor(all));
    const { press } = typist(keymap);
    expect(press({ key: 'l' }).did).toEqual(['tool:line']);
    expect(press({ key: ' ' }).did).toEqual(['tool:select']);
    expect(press({ key: 'p' }).did).toEqual(['tool:pushpull']);
    expect(press({ key: 'z', ctrl: true }).did).toEqual(['undo']);
    expect(press({ key: 'z', ctrl: true, shift: true }).did).toEqual(['redo']);
    expect(press({ key: 'y', ctrl: true }).did).toEqual(['redo']);
    expect(press({ key: 'z', shift: true }).did).toEqual(['zoomExtents']);
    expect(press({ key: 'g' }).did).toEqual(['makeGroup']);
    expect(press({ key: 'g', ctrl: true, shift: true }).did).toEqual(['explode']);
    expect(press({ key: 's', ctrl: true, shift: true }).did).toEqual(['saveDocumentAs']);
    expect(press({ key: 'escape' }).did).toEqual(['cancel']);
    expect(press({ key: 'arrowup' }).did).toEqual(['lockZ']);
    expect(press({ key: 'arrowright', shift: true }).did).toEqual(['lockX']); // Shift held for an inference lock
    expect(press({ key: 'delete' }).did).toEqual(['delete']);
    expect(press({ key: 'backspace' }).did).toEqual(['delete']); // nothing typed: erases
    expect(press({ key: 'k', ctrl: true }).did).toEqual(['toggleAssistant']); // the assistant pane
    expect(keymap.labelOf('toggleAssistant')).toBe('Ctrl+K');
    // Every tool with a documented key has a command, and no key is used twice.
    for (const t of all) if (t.shortcut) expect(keymap.lookup({ key: t.shortcut })).toBe(`tool:${t.id}`);
    const used = keymap.commands.flatMap((c) => keymap.keysOf(c.id).map((k) => JSON.stringify(k)));
    expect(new Set(used).size).toBe(used.length);
  });

  it('arrow locks also work with Ctrl held to copy; other keys do not lose Ctrl', () => {
    const { press } = typist(new Keymap(commandsFor(all)));
    expect(press({ key: 'arrowright', ctrl: true }).did).toEqual(['lockX']);
    expect(press({ key: 'arrowleft', ctrl: true }).did).toEqual(['lockY']);
    expect(press({ key: 'arrowup', ctrl: true }).did).toEqual(['lockZ']);
    expect(press({ key: 'arrowdown', ctrl: true, shift: true }).did).toEqual(['lockParallel']);
    expect(press({ key: 'delete', ctrl: true })).toEqual({ used: false, did: [] });
    expect(press({ key: 'escape', ctrl: true })).toEqual({ used: false, did: [] });
  });

  it('arrow locks also work with Alt held to place freely; other keys do not lose Alt', () => {
    const { press } = typist(new Keymap(commandsFor(all)));
    expect(press({ key: 'arrowright', alt: true }).did).toEqual(['lockX']);
    expect(press({ key: 'arrowleft', alt: true }).did).toEqual(['lockY']); // not Back in a browser
    expect(press({ key: 'arrowup', alt: true }).did).toEqual(['lockZ']);
    expect(press({ key: 'arrowdown', alt: true, shift: true }).did).toEqual(['lockParallel']);
    expect(press({ key: 'delete', alt: true })).toEqual({ used: false, did: [] });
    expect(press({ key: 'escape', alt: true })).toEqual({ used: false, did: [] });
  });

  it('a remapped key works and the old key does nothing', () => {
    const keymap = new Keymap(commandsFor(all));
    expect(keymap.assign('tool:line', { key: 'j' })).toEqual({ ok: true, displaced: [] });
    const { press } = typist(keymap);
    expect(press({ key: 'j' }).did).toEqual(['tool:line']);
    expect(press({ key: 'l' })).toEqual({ used: false, did: [] });
    expect(keymap.labelOf('tool:line')).toBe('J');

    // The tool manager activates what the command names.
    const manager = new ToolManager(
      { setLeftDragMode: () => {}, setTouchStyle: () => {}, setContextMenu: () => {} } as never,
      new World().ctx,
    );
    for (const t of all) manager.register(t);
    expect(manager.command('tool:line')).toBe(true);
    expect(manager.active?.id).toBe('line');
    expect(manager.command('undo')).toBe(false);
  });

  it('keeps a key stored under the tool\u2019s earlier id working: tool:followMe activates Sweep', () => {
    const { prefs } = new MemoryPlatform();
    prefs.set('boxelino.keymap', JSON.stringify({ 'tool:followMe': [{ key: 'j' }] }));
    const keymap = new Keymap(commandsFor(all), prefs);
    const { press } = typist(keymap);
    expect(press({ key: 'j' }).did).toEqual(['tool:followMe']);
    expect(press({ key: 'w' })).toEqual({ used: false, did: [] });

    const manager = new ToolManager(
      { setLeftDragMode: () => {}, setTouchStyle: () => {}, setContextMenu: () => {} } as never,
      new World().ctx,
    );
    for (const t of all) manager.register(t);
    expect(manager.command('tool:followMe')).toBe(true);
    expect(manager.active?.label).toBe('Sweep');
  });

  it('refuses digits and measurement characters, and explains why', () => {
    const keymap = new Keymap(commandsFor(all));
    const five = keymap.assign('tool:line', { key: '5' });
    expect(five.ok).toBe(false);
    expect(!five.ok && five.reason).toMatch(/Digits start typing a value/);
    for (const key of ['.', ',', '-', '+', '/', '[', ']', ':', 'enter', 'backspace'])
      expect(keymap.assign('tool:line', { key }).ok).toBe(false);
    expect(keymap.lookup({ key: 'l' })).toBe('tool:line'); // unchanged
    // A digit always types, whatever the keymap says.
    const { press } = typist(keymap);
    expect(press({ key: '5' }).did).toEqual(['vcb:5']);
    // Letters continue a typed value, and are shortcuts only when nothing is typed.
    expect(press({ key: 'm' }).did).toEqual(['vcb:m']);
  });

  it('takes a key from the command that had it, and resets to the documented keys', () => {
    const keymap = new Keymap(commandsFor(all));
    expect(keymap.conflicts('tool:eraser', { key: 'l' })).toEqual(['tool:line']);
    expect(keymap.assign('tool:eraser', { key: 'l' })).toEqual({ ok: true, displaced: ['tool:line'] });
    expect(keymap.lookup({ key: 'l' })).toBe('tool:eraser');
    expect(keymap.keysOf('tool:line')).toEqual([]);
    expect(keymap.lookup({ key: 'e' })).toBeNull();
    keymap.reset('tool:line');
    expect(keymap.keysOf('tool:line')).toEqual([{ key: 'l' }]);
    keymap.reset();
    expect(keymap.lookup({ key: 'e' })).toBe('tool:eraser');
    expect(comboLabel({ key: 's', ctrl: true, shift: true })).toBe('Ctrl+Shift+S');
    expect(comboLabel({ key: ' ' })).toBe('Space');
  });

  it('reads keyboard events as key combos', () => {
    const ev = (
      key: string,
      mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {},
    ) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
    expect(comboOf(ev('L'))).toEqual({ key: 'l' });
    expect(comboOf(ev('Z', { shiftKey: true }))).toEqual({ key: 'z', shift: true });
    expect(comboOf(ev('s', { metaKey: true }))).toEqual({ key: 's', ctrl: true });
    expect(comboOf(ev('%', { shiftKey: true }))).toEqual({ key: '%' }); // Shift made the character
    expect(comboOf(ev('ArrowUp', { shiftKey: true }))).toEqual({ key: 'arrowup', shift: true });
  });
});

describe('input rules for every tool (v1 close-out)', () => {
  const toolFiles = readdirSync(join(import.meta.dirname, '../src/tools')).filter((f) => f.endsWith('.ts'));
  const source = (f: string) => readFileSync(join(import.meta.dirname, '../src/tools', f), 'utf8');

  it('no tool reads raw input: no DOM events, keys, window or document', () => {
    const raw =
      /\b(addEventListener|KeyboardEvent|PointerEvent|MouseEvent|TouchEvent|clientX|clientY|\.key\b|window\.|document\.)/;
    expect(toolFiles.filter((f) => raw.test(source(f)))).toEqual([]);
  });

  it('pick radii and drag distances come from the pointer event, not from constants in the tools', () => {
    // Thresholds depend on the pointer type: tools use e.thresholds.
    expect(
      toolFiles.filter((f) => /pickRadius\s*[:=]\s*\d|dragStart\s*[:=]\s*\d|doubleClickMs\s*[:=]\s*\d/.test(source(f))),
    ).toEqual([]);
    expect(thresholdsFor('touch').pickRadius).toBeGreaterThan(thresholdsFor('mouse').pickRadius);
  });

  /** What a tool left in the model, independent of ids and order. */
  function fingerprint(w: World): string {
    const e = w.model.root;
    const points = [...e.vertices.values()]
      .map((v) =>
        v.position
          .toArray()
          .map((n) => Math.round(n))
          .join(','),
      )
      .sort();
    return JSON.stringify({
      edges: e.edges.size,
      faces: e.faces.size,
      guides: e.guides.size,
      dimensions: e.dimensions.size,
      notes: e.notes.size,
      points,
    });
  }

  const square = (w: World) => {
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    return w.faces[0]!;
  };

  /** Each case: a scene, then the same operation as clicks and as one press–drag–release (plus clicks for later steps). */
  const cases: {
    name: string;
    tool: () => Tool;
    setup?: (w: World) => void;
    clicks: Vector3[];
    drag: Vector3[];
    after?: Vector3[];
  }[] = [
    { name: 'Line', tool: () => new LineTool(), clicks: [P(0, 0), P(1000, 0)], drag: [P(0, 0), P(500, 0), P(1000, 0)] },
    {
      name: 'Rectangle',
      tool: () => new RectangleTool(),
      clicks: [P(0, 0), P(1000, 800)],
      drag: [P(0, 0), P(500, 400), P(1000, 800)],
    },
    {
      name: 'Circle',
      tool: () => new CircleTool(),
      clicks: [P(500, 500), P(1000, 500)],
      drag: [P(500, 500), P(800, 500), P(1000, 500)],
    },
    {
      name: 'Polygon',
      tool: () => new PolygonTool(),
      clicks: [P(500, 500), P(1000, 500)],
      drag: [P(500, 500), P(800, 500), P(1000, 500)],
    },
    {
      name: 'Arc',
      tool: () => new ArcTool(),
      clicks: [P(0, 0), P(1000, 0), P(500, 300)],
      drag: [P(0, 0), P(500, 0), P(1000, 0)],
      after: [P(500, 300)],
    },
    {
      name: 'Move',
      tool: () => new MoveTool(),
      setup: (w) => w.selection.set([], [square(w).id]),
      clicks: [P(500, 500), P(1700, 500)],
      drag: [P(500, 500), P(1100, 500), P(1700, 500)],
    },
    {
      name: 'Rotate',
      tool: () => new RotateTool(),
      setup: (w) => w.selection.set([], [square(w).id]),
      // About a corner, so a quarter turn moves the square (about its centre it would look the same).
      clicks: [P(0, 0), P(1000, 0), P(0, 1000)],
      drag: [P(0, 0), P(500, 0), P(1000, 0)],
      after: [P(0, 1000)],
    },
    {
      name: 'Offset',
      tool: () => new OffsetTool(),
      setup: (w) => void square(w),
      clicks: [P(500, 500), P(500, 300)],
      drag: [P(500, 500), P(500, 400), P(500, 300)],
    },
    {
      name: 'Protractor',
      tool: () => new ProtractorTool(),
      clicks: [P(-500, -500), P(500, -500), P(-500, 500)],
      drag: [P(-500, -500), P(0, -500), P(500, -500)],
      after: [P(-500, 500)],
    },
    {
      name: 'Dimension',
      tool: () => new DimensionTool(),
      setup: (w) => void square(w),
      clicks: [P(0, 0), P(1000, 1000), P(1500, 0)],
      drag: [P(0, 0), P(500, 500), P(1000, 1000)],
      after: [P(1500, 0)],
    },
    {
      name: 'Text',
      tool: () => new TextTool(),
      setup: (w) => void square(w),
      clicks: [P(1000, 1000), P(2000, 2000)],
      drag: [P(1000, 1000), P(1500, 1500), P(2000, 2000)],
    },
  ];

  for (const c of cases) {
    it(`${c.name} works with click–move–click and with press–drag–release`, () => {
      const byClicks = new World();
      c.setup?.(byClicks);
      const before = fingerprint(byClicks);
      byClicks.use(c.tool());
      for (const p of c.clicks) {
        byClicks.hoverAt(p);
        byClicks.click(p);
      }
      const clicked = fingerprint(byClicks);
      expect(clicked).not.toBe(before); // the operation did something

      const byDrag = new World();
      c.setup?.(byDrag);
      byDrag.use(c.tool());
      byDrag.hoverAt(c.drag[0]!);
      byDrag.drag(c.drag);
      for (const p of c.after ?? []) {
        byDrag.hoverAt(p);
        byDrag.click(p);
      }
      expect(fingerprint(byDrag)).toBe(clicked);
    });
  }

  it('what a tool previews on hover it also previews while the pointer is pressed and dragging', () => {
    for (const make of [
      () => new LineTool(),
      () => new RectangleTool(),
      () => new CircleTool(),
      () => new ArcTool(),
      () => new DimensionTool(),
    ]) {
      const w = new World();
      const tool = make();
      w.use(tool);
      w.send('down', P(0, 0));
      w.send('move', P(800, 600), { pressed: true, dragged: true });
      const shown = w.overlay.preview ?? w.overlay.band ?? w.overlay.segments;
      expect(shown, tool.label).not.toBeNull();
    }
  });
});
