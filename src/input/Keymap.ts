/**
 * The one table from keys to commands: every tool and action shortcut comes from here. `InputManager`
 * looks keys up, `ToolManager` activates the tools it names, and the app runs the actions and shows
 * the current keys in menus and tooltips. Remapped keys are saved through the platform's preferences.
 */

/** A key with its modifiers. `key` is lower-case: a character (`l`, ` ` for Space) or a key name (`delete`, `escape`, `arrowup`). */
export interface KeyCombo {
  key: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
}

/** Actions with shortcuts besides the tools (`tool:<id>`). */
export const ACTION_COMMANDS = [
  'undo',
  'redo',
  'selectAll',
  'deselect',
  'delete',
  'cancel',
  'newDocument',
  'openDocument',
  'saveDocument',
  'saveDocumentAs',
  'makeGroup',
  'explode',
  'zoomExtents',
  'toggleAssistant',
  'lockX',
  'lockY',
  'lockZ',
  'lockParallel',
] as const;

export type ActionCommand = (typeof ACTION_COMMANDS)[number];
export type CommandId = ActionCommand | `tool:${string}`;

export interface CommandDef {
  id: CommandId;
  label: string;
  /** Where the shortcut sheet and the editor list it. */
  group: string;
  /** The documented keys (the user guide's shortcut page). */
  defaults: KeyCombo[];
}

/** The actions' documented keys. Tools add theirs from `Tool.shortcut`. */
export const ACTION_DEFS: readonly CommandDef[] = [
  { id: 'undo', label: 'Undo', group: 'Edit', defaults: [{ key: 'z', ctrl: true }] },
  {
    id: 'redo',
    label: 'Redo',
    group: 'Edit',
    defaults: [
      { key: 'y', ctrl: true },
      { key: 'z', ctrl: true, shift: true },
    ],
  },
  { id: 'delete', label: 'Delete', group: 'Edit', defaults: [{ key: 'delete' }] },
  { id: 'selectAll', label: 'Select All', group: 'Edit', defaults: [{ key: 'a', ctrl: true }] },
  {
    id: 'deselect',
    label: 'Deselect',
    group: 'Edit',
    defaults: [{ key: 'a', ctrl: true, shift: true }],
  },
  { id: 'cancel', label: 'Cancel / Deselect', group: 'Edit', defaults: [{ key: 'escape' }] },
  { id: 'makeGroup', label: 'Make Group', group: 'Edit', defaults: [{ key: 'g' }] },
  { id: 'explode', label: 'Explode', group: 'Edit', defaults: [{ key: 'g', ctrl: true, shift: true }] },
  { id: 'newDocument', label: 'New', group: 'File', defaults: [{ key: 'n', ctrl: true }] },
  { id: 'openDocument', label: 'Open…', group: 'File', defaults: [{ key: 'o', ctrl: true }] },
  { id: 'saveDocument', label: 'Save', group: 'File', defaults: [{ key: 's', ctrl: true }] },
  { id: 'saveDocumentAs', label: 'Save As…', group: 'File', defaults: [{ key: 's', ctrl: true, shift: true }] },
  { id: 'zoomExtents', label: 'Zoom Extents', group: 'View', defaults: [{ key: 'z', shift: true }] },
  { id: 'toggleAssistant', label: 'Assistant', group: 'View', defaults: [{ key: 'k', ctrl: true }] },
  { id: 'lockX', label: 'Lock to the red axis', group: 'Inference', defaults: [{ key: 'arrowright' }] },
  { id: 'lockY', label: 'Lock to the green axis', group: 'Inference', defaults: [{ key: 'arrowleft' }] },
  { id: 'lockZ', label: 'Lock to the blue axis', group: 'Inference', defaults: [{ key: 'arrowup' }] },
  { id: 'lockParallel', label: 'Lock parallel or perpendicular', group: 'Inference', defaults: [{ key: 'arrowdown' }] },
];

/**
 * Keys that cannot be assigned: digits and the other characters that start or continue a
 * measurements-box value, and the keys that edit and enter it. (Letters can be assigned: they
 * only go to the measurements box while it already holds text.)
 */
const RESERVED = /^[0-9.,\-+/[\]°'":]$/;
const RESERVED_NAMES = new Set(['enter', 'backspace', 'tab', 'shift', 'control', 'alt', 'meta']);

const PREFS_KEY = 'boxelino.keymap';

interface Prefs {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export type AssignResult = { ok: true; displaced: CommandId[] } | { ok: false; reason: string };

/** The same key with the same modifiers. */
export function sameCombo(a: KeyCombo, b: KeyCombo): boolean {
  return a.key === b.key && !!a.ctrl === !!b.ctrl && !!a.shift === !!b.shift && !!a.alt === !!b.alt;
}

/** How a key is shown in menus, tooltips and the shortcut sheet, for example `Ctrl+Shift+S`, `Space` or `→`. */
export function comboLabel(combo: KeyCombo): string {
  const names: Record<string, string> = {
    ' ': 'Space',
    delete: 'Del',
    escape: 'Esc',
    arrowright: '→',
    arrowleft: '←',
    arrowup: '↑',
    arrowdown: '↓',
    home: 'Home',
    end: 'End',
    pageup: 'PgUp',
    pagedown: 'PgDn',
    insert: 'Ins',
  };
  const key =
    names[combo.key] ??
    (combo.key.length === 1 ? combo.key.toUpperCase() : combo.key[0]!.toUpperCase() + combo.key.slice(1));
  return [combo.ctrl && 'Ctrl', combo.alt && 'Alt', combo.shift && 'Shift', key].filter(Boolean).join('+');
}

/** Why a key cannot be assigned, or null when it can. */
export function refusal(combo: KeyCombo): string | null {
  if (RESERVED_NAMES.has(combo.key))
    return `${comboLabel(combo)} is used to type in the measurements box and cannot be a shortcut.`;
  if (!combo.ctrl && !combo.alt && RESERVED.test(combo.key)) {
    return /[0-9]/.test(combo.key)
      ? `Digits start typing a value in the measurements box, so ${combo.key} cannot be a shortcut.`
      : `“${combo.key}” is part of values typed in the measurements box, so it cannot be a shortcut.`;
  }
  if (!combo.key) return 'That key cannot be a shortcut.';
  return null;
}

export class Keymap {
  private readonly defs = new Map<CommandId, CommandDef>();
  private readonly keys = new Map<CommandId, KeyCombo[]>();
  private readonly listeners = new Set<() => void>();

  constructor(
    commands: readonly CommandDef[],
    private readonly prefs: Prefs | null = null,
  ) {
    for (const c of commands) {
      this.defs.set(c.id, { ...c, defaults: c.defaults.map((k) => ({ ...k })) });
      this.keys.set(
        c.id,
        c.defaults.map((k) => ({ ...k })),
      );
    }
    this.load();
  }

  /** The commands, in the order they were given. */
  get commands(): CommandDef[] {
    return [...this.defs.values()];
  }

  /** The command a key runs, if any. */
  lookup(combo: KeyCombo): CommandId | null {
    for (const [id, list] of this.keys) if (list.some((k) => sameCombo(k, combo))) return id;
    return null;
  }

  /** The keys of a command, current first. */
  keysOf(id: CommandId): KeyCombo[] {
    return (this.keys.get(id) ?? []).map((k) => ({ ...k }));
  }

  /** The label of a command's first key, for menus and tooltips; undefined when it has none. */
  labelOf(id: CommandId): string | undefined {
    const first = this.keys.get(id)?.[0];
    return first ? comboLabel(first) : undefined;
  }

  /** Other commands that already use a key. */
  conflicts(id: CommandId, combo: KeyCombo): CommandId[] {
    return [...this.keys]
      .filter(([other, list]) => other !== id && list.some((k) => sameCombo(k, combo)))
      .map(([other]) => other);
  }

  /**
   * Makes `combo` the key of `id` (replacing its keys). A key that cannot be a shortcut is refused
   * with the reason; a key another command used is taken from it (`displaced` names them).
   */
  assign(id: CommandId, combo: KeyCombo): AssignResult {
    if (!this.defs.has(id)) return { ok: false, reason: 'There is no such command.' };
    const reason = refusal(combo);
    if (reason) return { ok: false, reason };
    const displaced = this.conflicts(id, combo);
    for (const other of displaced)
      this.keys.set(
        other,
        this.keys.get(other)!.filter((k) => !sameCombo(k, combo)),
      );
    this.keys.set(id, [
      {
        key: combo.key,
        ...(combo.ctrl && { ctrl: true }),
        ...(combo.shift && { shift: true }),
        ...(combo.alt && { alt: true }),
      },
    ]);
    this.changed();
    return { ok: true, displaced };
  }

  /** Removes every key of a command. */
  clear(id: CommandId): void {
    if (!this.keys.get(id)?.length) return;
    this.keys.set(id, []);
    this.changed();
  }

  /** Back to the documented keys: one command, or all of them. */
  reset(id?: CommandId): void {
    for (const [cid, def] of this.defs)
      if (id === undefined || cid === id)
        this.keys.set(
          cid,
          def.defaults.map((k) => ({ ...k })),
        );
    this.changed();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Only the commands whose keys differ from their defaults are saved. */
  private save(): void {
    const changed: Record<string, KeyCombo[]> = {};
    for (const [id, def] of this.defs) {
      const now = this.keys.get(id)!;
      const same = now.length === def.defaults.length && now.every((k, i) => sameCombo(k, def.defaults[i]!));
      if (!same) changed[id] = now;
    }
    try {
      this.prefs?.set(PREFS_KEY, JSON.stringify(changed));
    } catch {
      /* storage unavailable: the remap lasts for this session */
    }
  }

  /** Reads saved remaps. Corrupt entries, unknown commands and keys that are not allowed are skipped. */
  private load(): void {
    let saved: unknown;
    try {
      saved = JSON.parse(this.prefs?.get(PREFS_KEY) ?? 'null');
    } catch {
      return;
    }
    if (!saved || typeof saved !== 'object') return;
    for (const [id, list] of Object.entries(saved as Record<string, unknown>)) {
      if (!this.defs.has(id as CommandId) || !Array.isArray(list)) continue;
      const combos = list.filter(
        (k): k is KeyCombo =>
          !!k && typeof k === 'object' && typeof (k as KeyCombo).key === 'string' && refusal(k as KeyCombo) === null,
      );
      const valid = combos.map((k) => ({
        key: k.key,
        ...(k.ctrl === true && { ctrl: true }),
        ...(k.shift === true && { shift: true }),
        ...(k.alt === true && { alt: true }),
      }));
      // A saved key wins over a default another command still has.
      for (const k of valid)
        for (const other of this.conflicts(id as CommandId, k))
          this.keys.set(
            other,
            this.keys.get(other)!.filter((x) => !sameCombo(x, k)),
          );
      this.keys.set(id as CommandId, valid);
    }
  }

  private changed(): void {
    this.save();
    for (const l of this.listeners) l();
  }
}

/** The keymap's commands: every tool (with its documented key) and every action. */
export function commandsFor(
  tools: readonly { id: string; label: string; shortcut?: string }[],
  toolGroup = 'Tools',
): CommandDef[] {
  return [
    ...tools.map((t): CommandDef => ({
      id: `tool:${t.id}`,
      label: t.label,
      group: toolGroup,
      defaults: t.shortcut ? [{ key: t.shortcut }] : [],
    })),
    ...ACTION_DEFS.map((d) => ({ ...d, defaults: d.defaults.map((k) => ({ ...k })) })),
  ];
}
