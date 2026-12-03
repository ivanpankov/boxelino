import type { NativeCommand, NativeItem, NativeSubmenu, SystemItem } from '../src/ui/nativeMenu';

/**
 * One item of an Electron menu template: the subset of `MenuItemConstructorOptions` used here, as
 * plain data so it is built and tested without Electron.
 */
export interface TemplateItem {
  label?: string;
  type?: 'normal' | 'checkbox' | 'separator' | 'submenu';
  role?: string;
  enabled?: boolean;
  checked?: boolean;
  accelerator?: string;
  registerAccelerator?: boolean;
  submenu?: TemplateItem[];
  click?: () => void;
}

const ROLES: Record<SystemItem, string> = {
  Services: 'services',
  Hide: 'hide',
  HideOthers: 'hideOthers',
  ShowAll: 'unhide',
  Quit: 'quit',
  Cut: 'cut',
  Copy: 'copy',
  Paste: 'paste',
};

/**
 * The Electron menu template for the native menu description. On Windows and Linux the menu only
 * shows each shortcut (`registerAccelerator: false`): `InputManager` stays the one handler of keys,
 * so nothing fires twice. On macOS the menu takes the key, and its item runs the same command.
 */
export function menuTemplate(
  submenus: NativeSubmenu[],
  { macos, onClick }: { macos: boolean; onClick: (id: string) => void },
): TemplateItem[] {
  const item = (i: NativeItem): TemplateItem => {
    switch (i.kind) {
      case 'separator':
        return { type: 'separator' };
      case 'system':
        return { role: ROLES[i.item] };
      case 'item':
      case 'check':
        return {
          label: i.text,
          type: i.kind === 'check' ? 'checkbox' : 'normal',
          enabled: i.enabled,
          ...(i.kind === 'check' && { checked: i.checked }),
          ...(i.accelerator && { accelerator: i.accelerator, registerAccelerator: macos }),
          click: () => onClick(i.id),
        };
      case 'submenu':
        return { label: i.text, type: 'submenu', enabled: i.enabled, submenu: i.items.map(item) };
    }
  };
  return submenus.map((s) => ({ label: s.text, submenu: s.items.map(item) }));
}

/**
 * The menu description the page sent, checked field by field: the page's data is not trusted to
 * be well formed. Throws on anything else.
 */
export function parseSubmenus(value: unknown): NativeSubmenu[] {
  const fail = (): never => {
    throw new Error('Malformed menu');
  };
  const text = (v: unknown, max = 200): string => (typeof v === 'string' && v.length <= max ? v : fail());
  const bool = (v: unknown): boolean => (typeof v === 'boolean' ? v : fail());
  const accelerator = (v: unknown): string | undefined => (v === undefined ? undefined : text(v, 60));
  const list = (v: unknown): unknown[] => (Array.isArray(v) && v.length <= 200 ? v : fail());
  /** What a clickable item has. A file's name can be 255 characters long, so `longest` allows for it. */
  const command = (o: Record<string, unknown>, longest = 200) => {
    const acc = accelerator(o.accelerator);
    return {
      id: text(o.id, 40),
      text: text(o.text, longest),
      enabled: bool(o.enabled),
      ...(acc && { accelerator: acc }),
    };
  };
  /** A submenu holds commands only, so there is no second level to follow. */
  const parseCommand = (v: unknown): NativeCommand => {
    if (typeof v !== 'object' || v === null) return fail();
    const o = v as Record<string, unknown>;
    return o.kind === 'item' ? { kind: 'item', ...command(o, 300) } : fail();
  };
  const parseItem = (v: unknown): NativeItem => {
    if (typeof v !== 'object' || v === null) return fail();
    const o = v as Record<string, unknown>;
    switch (o.kind) {
      case 'separator':
        return { kind: 'separator' };
      case 'system':
        return typeof o.item === 'string' && o.item in ROLES ? { kind: 'system', item: o.item as SystemItem } : fail();
      case 'item':
        return { kind: 'item', ...command(o) };
      case 'check':
        return { kind: 'check', ...command(o), checked: bool(o.checked) };
      case 'submenu':
        return {
          kind: 'submenu',
          text: text(o.text),
          enabled: bool(o.enabled),
          items: list(o.items).map(parseCommand),
        };
      default:
        return fail();
    }
  };
  if (!Array.isArray(value) || value.length > 20) return fail();
  return value.map((s) => {
    if (typeof s !== 'object' || s === null) return fail();
    const o = s as Record<string, unknown>;
    return { text: text(o.text), items: list(o.items).map(parseItem) };
  });
}
