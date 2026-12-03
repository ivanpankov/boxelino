import { describe, expect, it } from 'vitest';
import { CloseGuard } from '../electron/close';
import { type TemplateItem, menuTemplate } from '../electron/menu';
import { nativeMenu } from '../src/ui/nativeMenu';
import { menuWorld } from './helpers';

/** The Electron menu template and the held close. */
describe('Electron menu template from the app menus', () => {
  it('keeps every label, state and accelerator, and sends the item id on click', async () => {
    const w = menuWorld();
    w.state.recent = [{ id: '/a', name: 'a.boxe' }];
    const native = await nativeMenu(w.menus);
    const clicked: string[] = [];
    const template = menuTemplate(native.submenus, { macos: false, onClick: (id) => clicked.push(id) });
    expect(template.map((m) => m.label)).toEqual(native.submenus.map((s) => s.text));
    let items = 0;
    native.submenus.forEach((s, m) => {
      s.items.forEach((n, i) => {
        const t = template[m]!.submenu![i]!;
        if (n.kind === 'separator') return expect(t).toEqual({ type: 'separator' });
        if (n.kind === 'system') return;
        if (n.kind === 'submenu') {
          expect(t).toMatchObject({ label: n.text, type: 'submenu', enabled: n.enabled });
          expect(t.submenu!.map((c) => c.label)).toEqual(n.items.map((c) => c.text));
          t.submenu![0]!.click!();
          expect(clicked.at(-1)).toBe(n.items[0]!.id);
          return;
        }
        items++;
        expect(t.label).toBe(n.text);
        expect(t.enabled).toBe(n.enabled);
        expect(t.type).toBe(n.kind === 'check' ? 'checkbox' : 'normal');
        if (n.kind === 'check') expect(t.checked).toBe(n.checked);
        expect(t.accelerator).toBe(n.accelerator);
        t.click!();
        expect(clicked.at(-1)).toBe(n.id);
      });
    });
    expect(items).toBeGreaterThan(30); // the real menus, not an empty description
    expect(template.flatMap((m) => m.submenu!).some((t) => t.accelerator === 'CmdOrCtrl+S')).toBe(true);
  });

  it('only shows shortcuts on Windows and Linux; on macOS the menu takes them', async () => {
    const native = await nativeMenu(menuWorld().menus);
    const withKeys = (t: TemplateItem[]) => t.flatMap((m) => m.submenu!).filter((i) => i.accelerator);
    const other = withKeys(menuTemplate(native.submenus, { macos: false, onClick: () => {} }));
    expect(other.length).toBeGreaterThan(5);
    expect(other.every((i) => i.registerAccelerator === false)).toBe(true);
    const mac = await nativeMenu(menuWorld().menus, { macos: true });
    expect(
      withKeys(menuTemplate(mac.submenus, { macos: true, onClick: () => {} })).every(
        (i) => i.registerAccelerator === true,
      ),
    ).toBe(true);
  });

  it('gives macOS system items their roles', async () => {
    const mac = await nativeMenu(menuWorld().menus, { macos: true });
    const roles = menuTemplate(mac.submenus, { macos: true, onClick: () => {} })
      .flatMap((m) => m.submenu!)
      .map((i) => i.role)
      .filter(Boolean);
    expect(roles).toEqual(
      expect.arrayContaining(['services', 'hide', 'hideOthers', 'unhide', 'quit', 'cut', 'copy', 'paste']),
    );
  });
});

describe('the held close', () => {
  function guard() {
    const log: string[] = [];
    const g = new CloseGuard(
      () => log.push('ask'),
      () => log.push('destroy'),
    );
    const close = () => {
      let prevented = false;
      g.onClose({ preventDefault: () => void (prevented = true) });
      return prevented ? 'held' : 'closes';
    };
    return { g, log, close };
  }

  it('does not hold before the page says so', () => {
    const { close, log } = guard();
    expect(close()).toBe('closes');
    expect(log).toEqual([]);
  });

  it('asks the page, and closes on a true answer', () => {
    const { g, close, log } = guard();
    g.hold();
    expect(close()).toBe('held');
    g.answer(true);
    expect(log).toEqual(['ask', 'destroy']);
    expect(close()).toBe('closes'); // the destroy's own close event is not held again
  });

  it('stays open on a false answer, and asks again next time', () => {
    const { g, close, log } = guard();
    g.hold();
    close();
    g.answer(false);
    expect(close()).toBe('held');
    expect(log).toEqual(['ask', 'ask']);
  });

  it('asks once at a time, and ignores an answer nobody asked for', () => {
    const { g, close, log } = guard();
    g.hold();
    g.answer(true);
    close();
    expect(close()).toBe('held');
    expect(log).toEqual(['ask']);
  });

  it('closes when the page crashes or hangs during a close, and does not hold a hung page', () => {
    const crash = guard();
    crash.g.hold();
    crash.close();
    crash.g.pageGone();
    expect(crash.log).toEqual(['ask', 'destroy']);

    const hang = guard();
    hang.g.hold();
    hang.close();
    hang.g.setHung(true);
    expect(hang.log).toEqual(['ask', 'destroy']);

    const idle = guard();
    idle.g.hold();
    idle.g.setHung(true);
    expect(idle.close()).toBe('closes');
    idle.g.setHung(false);
    expect(idle.close()).toBe('held');
  });

  it('does not hold after a crash or from the start of a reload, until the page holds again', () => {
    const { g, close } = guard();
    g.hold();
    g.pageGone();
    expect(close()).toBe('closes');
    g.hold();
    g.pageLoading();
    expect(close()).toBe('closes');
    g.hold();
    expect(close()).toBe('held');
  });
});
