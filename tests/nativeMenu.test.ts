import { describe, expect, it } from 'vitest';
import { type NativeItem, type NativeMenu, nativeMenu, toAccelerator } from '../src/ui/nativeMenu';
import type { MenuDef, MenuItem } from '../src/ui/MenuBar';
import { addUpdateMenuItem } from '../src/app/menus';
import { menuWorld } from './helpers';

/** The in-app items of each menu that run something, submenus' included, as they are when the menu opens. */
async function inApp(menus: MenuDef[]): Promise<{ menu: string; item: MenuItem }[]> {
  const out: { menu: string; item: MenuItem }[] = [];
  for (const menu of menus)
    for (const entry of menu.items) {
      if (entry === 'separator') continue;
      if ('items' in entry) for (const item of await entry.items()) out.push({ menu: menu.label, item });
      else out.push({ menu: menu.label, item: entry });
    }
  return out;
}

type Clickable = Extract<NativeItem, { id: string }>;
const clickables = (native: NativeMenu, menu?: string): Clickable[] =>
  native.submenus
    .filter((s) => menu === undefined || s.text === menu)
    .flatMap((s) => s.items)
    .flatMap((i): NativeItem[] => (i.kind === 'submenu' ? i.items : [i]))
    .filter((i): i is Clickable => 'id' in i);
const recent = (native: NativeMenu) =>
  native.submenus.find((s) => s.text === 'File')!.items.find((i) => i.kind === 'submenu')!;
/** A menu's own entries by name, a submenu marked with ">" and a separator with "-". */
const names = (native: NativeMenu, menu: string) =>
  native.submenus
    .find((s) => s.text === menu)!
    .items.map((i) => (i.kind === 'submenu' ? `${i.text} >` : 'text' in i ? i.text : '-'));
const find = (native: NativeMenu, menu: string, text: string) => clickables(native, menu).find((i) => i.text === text)!;

describe('native menu from the app menus', () => {
  it('has a counterpart for every in-app item, with the same label, state and shortcut', async () => {
    const w = menuWorld();
    w.state.recent = [{ id: '/home/me/a.boxe', name: 'a.boxe' }];
    w.state.selection = true;
    w.state.on.add('assistant');
    const native = await nativeMenu(w.menus);
    expect(native.submenus.map((s) => s.text)).toEqual(w.menus.map((m) => m.label));

    const items = await inApp(w.menus);
    expect(items.length).toBeGreaterThan(50);
    for (const { menu, item } of items) {
      const counterpart = find(native, menu, item.label);
      expect(counterpart, `${menu} → ${item.label}`).toBeDefined();
      expect(counterpart.enabled).toBe(item.enabled ? item.enabled() : true);
      expect(counterpart.kind).toBe(item.checked ? 'check' : 'item');
      if (item.checked && counterpart.kind === 'check') expect(counterpart.checked).toBe(item.checked());
      const shortcut = typeof item.shortcut === 'function' ? item.shortcut() : item.shortcut;
      expect(counterpart.accelerator).toBe(shortcut ? toAccelerator(shortcut) : undefined);
      if (shortcut) expect(counterpart.accelerator, `${menu} → ${item.label} (${shortcut})`).toBeDefined();
    }
    expect(clickables(native)).toHaveLength(items.length);
  });

  it('gives the documented accelerators, with Ctrl as CmdOrCtrl', async () => {
    const native = await nativeMenu(menuWorld().menus);
    expect(find(native, 'File', 'Save').accelerator).toBe('CmdOrCtrl+S');
    expect(find(native, 'File', 'Save As…').accelerator).toBe('CmdOrCtrl+Shift+S');
    expect(find(native, 'Edit', 'Undo').accelerator).toBe('CmdOrCtrl+Z');
    expect(find(native, 'Edit', 'Redo').accelerator).toBe('CmdOrCtrl+Y');
    expect(find(native, 'Edit', 'Delete').accelerator).toBe('Delete');
    expect(find(native, 'Edit', 'Explode').accelerator).toBe('CmdOrCtrl+Shift+G');
    expect(find(native, 'Draw', 'Line').accelerator).toBe('L');
    expect(find(native, 'View', 'Zoom Extents').accelerator).toBe('Shift+Z');
    expect(find(native, 'Edit', 'Make Component').accelerator).toBeUndefined();
  });

  it('reads states when built: enabled, checked, the active tool and the recent files', async () => {
    const w = menuWorld();
    let native = await nativeMenu(w.menus);
    expect(find(native, 'Edit', 'Undo').enabled).toBe(false);
    expect(find(native, 'View', 'Grid')).toMatchObject({ kind: 'check', checked: true });
    expect(find(native, 'Tools', 'Select')).toMatchObject({ kind: 'check', checked: true });
    // With no recent files Recent is there all the same, disabled and with nothing in it.
    const file = ['New', 'Open…', 'Recent >', '-', 'Save', 'Save As…', '-', 'Import…', 'Export…'];
    expect(names(native, 'File')).toEqual(file);
    expect(recent(native)).toEqual({ kind: 'submenu', text: 'Recent', enabled: false, items: [] });

    w.state.canUndo = true;
    w.state.on.delete('grid');
    w.state.tool = 'line';
    w.state.recent = [
      { id: '/b', name: 'b.boxe' },
      { id: '/a', name: 'a.boxe' },
    ];
    native = await nativeMenu(w.menus);
    expect(find(native, 'Edit', 'Undo').enabled).toBe(true);
    expect(find(native, 'View', 'Grid')).toMatchObject({ checked: false });
    expect(find(native, 'Draw', 'Line')).toMatchObject({ checked: true });
    expect(names(native, 'File')).toEqual(file);
    expect(recent(native)).toMatchObject({
      enabled: true,
      items: [
        { kind: 'item', text: 'b.boxe', enabled: true },
        { kind: 'item', text: 'a.boxe', enabled: true },
      ],
    });
  });

  it('runs each recent file’s own run, and gives every item of the menu its own id', async () => {
    const w = menuWorld();
    w.state.recent = [
      { id: '/b', name: 'same.boxe' },
      { id: '/a', name: 'same.boxe' },
    ];
    const native = await nativeMenu(w.menus);
    const inside = recent(native);
    if (inside.kind !== 'submenu') throw new Error('not a submenu');
    for (const item of inside.items) native.actions.get(item.id)!();
    expect(w.ran).toEqual(['recent /b', 'recent /a']);
    const ids = clickables(native).map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('runs the item’s own run for its id', async () => {
    const w = menuWorld();
    w.state.recent = [{ id: '/a', name: 'a.boxe' }];
    const native = await nativeMenu(w.menus);
    native.actions.get(find(native, 'File', 'Save').id)!();
    native.actions.get(find(native, 'File', 'a.boxe').id)!();
    native.actions.get(find(native, 'Draw', 'Rectangle').id)!();
    native.actions.get(find(native, 'View', 'Grid').id)!();
    expect(w.ran).toEqual(['save', 'recent /a', 'tool rectangle', 'flip grid']);
  });

  it('has Customize Toolbar… before Zoom Extents, set apart, and runs it', async () => {
    const w = menuWorld();
    const view = w.menus.find((m) => m.label === 'View')!.items;
    const at = view.findIndex((e) => e !== 'separator' && e.label === 'Customize Toolbar…');
    expect([view[at - 1], view[at + 1]]).toEqual(['separator', 'separator']);
    expect(view[at + 2]).toMatchObject({ label: 'Zoom Extents' });
    expect(view[at]).not.toHaveProperty('enabled'); // it can always act

    const native = await nativeMenu(w.menus);
    expect(names(native, 'View').slice(-4)).toEqual(['-', 'Customize Toolbar…', '-', 'Zoom Extents']);
    const item = find(native, 'View', 'Customize Toolbar…');
    expect(item).toMatchObject({ kind: 'item', enabled: true });
    native.actions.get(item.id)!();
    expect(w.ran).toEqual(['customizeToolbar']);
  });

  it('has User Guide first in Help, in the app’s bar and the native one, on macOS too, and runs it', async () => {
    const w = menuWorld();
    const help = w.menus.find((m) => m.label === 'Help')!.items;
    expect(help.map((e) => (e === 'separator' ? '-' : e.label))).toEqual([
      'User Guide',
      'Keyboard Shortcuts',
      'About Boxelino',
    ]);
    expect(help[0]).not.toHaveProperty('enabled'); // it can always act
    expect(help[0]).not.toHaveProperty('shortcut');

    const native = await nativeMenu(w.menus);
    expect(names(native, 'Help')).toEqual(['User Guide', 'Keyboard Shortcuts', 'About Boxelino']);
    const item = find(native, 'Help', 'User Guide');
    expect(item).toMatchObject({ kind: 'item', enabled: true });
    native.actions.get(item.id)!();
    expect(w.ran).toEqual(['openGuide']);

    const mac = await nativeMenu(menuWorld().menus, { macos: true });
    expect(names(mac, 'Help')).toEqual(['User Guide', 'Keyboard Shortcuts']);
  });

  it('has Check for Updates… in Help only once the app says it can update, before About, and runs it', async () => {
    const w = menuWorld();
    const without = (await nativeMenu(w.menus)).submenus;
    expect(JSON.stringify(without)).not.toContain('Check for Updates');

    const ran: string[] = [];
    addUpdateMenuItem(w.menus, () => ran.push('check'));
    addUpdateMenuItem(w.menus, () => ran.push('again')); // once only
    const native = await nativeMenu(w.menus);
    expect(names(native, 'Help')).toEqual(['User Guide', 'Keyboard Shortcuts', 'Check for Updates…', 'About Boxelino']);
    native.actions.get(find(native, 'Help', 'Check for Updates…').id)!();
    expect(ran).toEqual(['check']);

    const mac = await nativeMenu(w.menus, { macos: true });
    expect(names(mac, 'Help')).toEqual(['User Guide', 'Keyboard Shortcuts', 'Check for Updates…']);
  });

  it('shows a remapped shortcut', async () => {
    const w = menuWorld();
    expect(w.keymap.assign('saveDocument', { key: 'w', ctrl: true }).ok).toBe(true);
    expect(w.keymap.assign('tool:line', { key: 'i' }).ok).toBe(true);
    const native = await nativeMenu(w.menus);
    expect(find(native, 'File', 'Save').accelerator).toBe('CmdOrCtrl+W');
    expect(find(native, 'Draw', 'Line').accelerator).toBe('I');
  });

  it('keeps separators between items only', async () => {
    const native = await nativeMenu(menuWorld().menus);
    for (const s of native.submenus) {
      expect(s.items[0]!.kind, s.text).not.toBe('separator');
      expect(s.items.at(-1)!.kind, s.text).not.toBe('separator');
      s.items.forEach((item, i) => {
        if (item.kind === 'separator') expect(s.items[i + 1]!.kind).not.toBe('separator');
      });
    }
  });

  it('on macOS adds the app menu with About and Preferences, and the system Cut, Copy and Paste', async () => {
    const w = menuWorld();
    const native = await nativeMenu(w.menus, { macos: true });
    expect(native.submenus.map((s) => s.text)).toEqual(['Boxelino', ...w.menus.map((m) => m.label)]);
    const app = native.submenus[0]!;
    expect(app.items.map((i) => ('text' in i ? i.text : i.kind === 'system' ? i.item : '-'))).toEqual([
      'About Boxelino',
      '-',
      'Preferences…',
      '-',
      'Services',
      '-',
      'Hide',
      'HideOthers',
      'ShowAll',
      '-',
      'Quit',
    ]);
    expect(find(native, 'Boxelino', 'Preferences…').accelerator).toBe('CmdOrCtrl+,');
    expect(find(native, 'Help', 'About Boxelino')).toBeUndefined();
    native.actions.get(find(native, 'Boxelino', 'About Boxelino').id)!();
    expect(w.ran).toEqual(['showAbout']);
    expect(native.submenus.find((s) => s.text === 'Edit')!.items.slice(-3)).toEqual([
      { kind: 'system', item: 'Cut' },
      { kind: 'system', item: 'Copy' },
      { kind: 'system', item: 'Paste' },
    ]);
  });
});

describe('accelerators from shortcut labels', () => {
  it('names keys as Electron does', () => {
    expect(toAccelerator('Ctrl+Alt+Shift+F5')).toBe('CmdOrCtrl+Alt+Shift+F5');
    expect(toAccelerator('Space')).toBe('Space');
    expect(toAccelerator('→')).toBe('Right');
    expect(toAccelerator('Esc')).toBe('Escape');
    expect(toAccelerator('PgDn')).toBe('PageDown');
    expect(toAccelerator('Ctrl+,')).toBe('CmdOrCtrl+,');
    expect(toAccelerator('[')).toBe('[');
    expect(toAccelerator('Shift+/')).toBe('Shift+/');
    expect(toAccelerator('Ctrl+-')).toBe('CmdOrCtrl+-');
    expect(toAccelerator('Ctrl++')).toBe('CmdOrCtrl+Plus');
    expect(toAccelerator('Ctrl+7')).toBe('CmdOrCtrl+7');
    expect(toAccelerator('Ctrl+Ü')).toBeUndefined(); // a key Electron cannot name: no accelerator
    expect(toAccelerator('')).toBeUndefined();
  });
});
