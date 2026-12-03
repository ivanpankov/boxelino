import type { MenuDef, MenuItem, SubmenuItem } from './MenuBar';

/** A native item that runs something when clicked. */
export type NativeCommand = { kind: 'item'; id: string; text: string; enabled: boolean; accelerator?: string };

/** One entry of a native menu, as plain data: the desktop shell turns it into native menu items. */
export type NativeItem =
  | NativeCommand
  | { kind: 'check'; id: string; text: string; enabled: boolean; checked: boolean; accelerator?: string }
  /** An item that opens a list of commands, one level deep. */
  | { kind: 'submenu'; text: string; enabled: boolean; items: NativeCommand[] }
  | { kind: 'separator' }
  /** An item the system provides (macOS app menu, text editing). */
  | { kind: 'system'; item: SystemItem };

export type SystemItem = 'Services' | 'Hide' | 'HideOthers' | 'ShowAll' | 'Quit' | 'Cut' | 'Copy' | 'Paste';

export interface NativeSubmenu {
  text: string;
  items: NativeItem[];
}

/** A native menu bar and what each of its items runs, by id. */
export interface NativeMenu {
  submenus: NativeSubmenu[];
  actions: Map<string, () => void>;
}

/**
 * The native menu bar for the app's menus: the same labels, separators, check marks, enabled states
 * and submenus (Recent files), with each item's current shortcut as an accelerator. States are read
 * now; the caller rebuilds the menu when they change. With `macos`, About and Preferences move to an
 * app menu in the macOS manner, and the system's Cut, Copy and Paste are added so text fields can use
 * them.
 */
export async function nativeMenu(menus: MenuDef[], { macos = false } = {}): Promise<NativeMenu> {
  const actions = new Map<string, () => void>();
  const base = (item: SubmenuItem, id: string) => {
    actions.set(id, () => item.run());
    const shortcut = typeof item.shortcut === 'function' ? item.shortcut() : item.shortcut;
    const accelerator = shortcut ? toAccelerator(shortcut) : undefined;
    return {
      id,
      text: item.label,
      enabled: item.enabled ? item.enabled() : true,
      ...(accelerator && { accelerator }),
    };
  };
  const native = (item: MenuItem, id: string): NativeItem =>
    item.checked ? { kind: 'check', ...base(item, id), checked: item.checked() } : { kind: 'item', ...base(item, id) };

  const submenus: NativeSubmenu[] = [];
  const appMenu: NativeItem[] = [];
  for (const [m, menu] of menus.entries()) {
    const items: NativeItem[] = [];
    let n = 0;
    for (const entry of menu.items) {
      if (entry === 'separator') items.push({ kind: 'separator' });
      else if ('items' in entry) {
        const inside = (await entry.items()).map((item): NativeCommand => ({
          kind: 'item',
          ...base(item, `${m}.${n++}`),
        }));
        items.push({ kind: 'submenu', text: entry.label, enabled: inside.length > 0, items: inside });
      } else {
        const item = native(entry, `${m}.${n++}`);
        if (macos && (entry.label === 'About Boxelino' || entry.label === 'Preferences…')) appMenu.push(item);
        else items.push(item);
      }
    }
    submenus.push({ text: menu.label, items: tidySeparators(items) });
  }

  if (macos) {
    const [about, preferences] = [
      appMenu.find((i) => i.kind === 'item' && i.text === 'About Boxelino'),
      appMenu.find((i) => i.kind === 'item' && i.text === 'Preferences…'),
    ];
    const prefs = preferences?.kind === 'item' ? { ...preferences, accelerator: 'CmdOrCtrl+,' } : undefined;
    submenus.unshift({
      text: 'Boxelino',
      items: tidySeparators([
        ...(about ? [about] : []),
        { kind: 'separator' },
        ...(prefs ? [prefs] : []),
        { kind: 'separator' },
        { kind: 'system', item: 'Services' },
        { kind: 'separator' },
        { kind: 'system', item: 'Hide' },
        { kind: 'system', item: 'HideOthers' },
        { kind: 'system', item: 'ShowAll' },
        { kind: 'separator' },
        { kind: 'system', item: 'Quit' },
      ]),
    });
    const edit = submenus.find((s) => s.text === 'Edit');
    edit?.items.push(
      { kind: 'separator' },
      { kind: 'system', item: 'Cut' },
      { kind: 'system', item: 'Copy' },
      { kind: 'system', item: 'Paste' },
    );
  }
  return { submenus, actions };
}

/** No separator first, last or twice in a row (a moved item can leave a gap). */
function tidySeparators(items: NativeItem[]): NativeItem[] {
  const out: NativeItem[] = [];
  for (const item of items) {
    if (item.kind === 'separator' && (out.length === 0 || out.at(-1)!.kind === 'separator')) continue;
    out.push(item);
  }
  while (out.at(-1)?.kind === 'separator') out.pop();
  return out;
}

/**
 * Key names in shortcut labels (`comboLabel`) as Electron accelerators name them. Punctuation is
 * the character itself, except `+`, which separates the parts and is `Plus`.
 */
const KEY_NAMES: Record<string, string> = {
  Space: 'Space',
  Del: 'Delete',
  Esc: 'Escape',
  '→': 'Right',
  '←': 'Left',
  '↑': 'Up',
  '↓': 'Down',
  Home: 'Home',
  End: 'End',
  PgUp: 'PageUp',
  PgDn: 'PageDown',
  Ins: 'Insert',
  ',': ',',
  '.': '.',
  '/': '/',
  '\\': '\\',
  ';': ';',
  "'": "'",
  '`': '`',
  '-': '-',
  '=': '=',
  '+': 'Plus',
  '[': '[',
  ']': ']',
};

/**
 * A shortcut label such as `Ctrl+Shift+S`, `Del` or `→` as an Electron accelerator
 * (`CmdOrCtrl+Shift+S`, `Delete`, `Right`): Ctrl is Cmd on macOS, as `InputManager` treats it.
 * Undefined for a key Electron cannot name.
 */
export function toAccelerator(label: string): string | undefined {
  const parts = label.endsWith('++') ? [...label.slice(0, -2).split('+').filter(Boolean), '+'] : label.split('+');
  const key = parts.pop();
  if (!key) return undefined;
  const modifiers = parts.map((m) => ({ Ctrl: 'CmdOrCtrl', Alt: 'Alt', Shift: 'Shift' })[m]);
  if (modifiers.some((m) => !m)) return undefined;
  const name = KEY_NAMES[key] ?? (/^[A-Z0-9]$/.test(key) ? key : /^F([1-9]|1[0-9]|2[0-4])$/.test(key) ? key : null);
  return name ? [...modifiers, name].join('+') : undefined;
}
