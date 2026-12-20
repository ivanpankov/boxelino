import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Autosave } from '../src/app/Autosave';
import { Document } from '../src/app/Document';
import { History } from '../src/commands/History';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { MAX_RECENT, type Prefs, toText } from '../src/io/platform/Platform';
import { DesktopPlatform, basename } from '../src/io/platform/DesktopPlatform';
import type { DesktopBridge } from '../src/io/platform/desktopBridge';
import { createElectronHost } from '../src/io/platform/electronHost';
import type { NativeSubmenu } from '../src/ui/nativeMenu';
import { FakeDesktopHost, menuWorld } from './helpers';

/** `DesktopPlatform` against a fake desktop shell. */
const FILTERS = [{ description: 'Boxelino files', extensions: ['.boxe'] }];
const DATA = FakeDesktopHost.APP_DATA;

function setup() {
  const host = new FakeDesktopHost();
  const values = new Map<string, string>();
  const prefs: Prefs = { get: (k) => values.get(k) ?? null, set: (k, v) => void values.set(k, v) };
  return { host, platform: new DesktopPlatform(host, prefs), values };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('DesktopPlatform files', () => {
  it('opens through the dialog and lists the file as recent; a cancelled dialog gives null', async () => {
    const { host, platform } = setup();
    host.put('/home/me/house.boxe', '{"a":1}');
    host.willOpen('/home/me/house.boxe');
    const opened = await platform.openFile(FILTERS);
    expect(opened?.ref).toEqual({ id: '/home/me/house.boxe', name: 'house.boxe' });
    expect(toText(opened!.bytes)).toBe('{"a":1}');
    expect(await platform.recentFiles()).toEqual([opened!.ref]);
    expect(JSON.parse(host.text(`${DATA}/recent.json`))).toEqual([opened!.ref]); // JSON in app data

    host.willOpen(null);
    expect(await platform.openFile(FILTERS)).toBeNull();
    expect(host.dialogs).toEqual(['open', 'open']);
  });

  it('imports through the dialog without listing the file as recent', async () => {
    const { host, platform } = setup();
    host.put('/home/me/chair.stl', 'solid');
    host.willOpen('/home/me/chair.stl');
    expect((await platform.openFile(FILTERS, { remember: false }))?.ref.name).toBe('chair.stl');
    expect(await platform.recentFiles()).toEqual([]);
  });

  it('saves in place to the same path with no dialog, and asks where for a new document', async () => {
    const { host, platform } = setup();
    host.put('/home/me/a.boxe', 'old');
    const ref = { id: '/home/me/a.boxe', name: 'a.boxe' };
    expect(await platform.saveFile(ref, 'new', 'a.boxe', FILTERS)).toEqual(ref);
    expect(host.text('/home/me/a.boxe')).toBe('new');
    expect(host.dialogs).toEqual([]); // no dialog, no download

    host.willSave('/home/me/b.boxe');
    const fresh = await platform.saveFile(null, 'data', 'Untitled.boxe', FILTERS);
    expect(fresh).toEqual({ id: '/home/me/b.boxe', name: 'b.boxe' });
    expect(host.text('/home/me/b.boxe')).toBe('data');
    expect(host.dialogs).toEqual(['save']);

    host.willSave(null);
    expect(await platform.saveFile(null, 'x', 'Untitled.boxe', FILTERS)).toBeNull();
    expect((await platform.recentFiles()).map((r) => r.name)).toEqual(['b.boxe', 'a.boxe']);
  });

  it('asks where to save when the file can no longer be written', async () => {
    const { host, platform } = setup();
    host.readOnly.add('/media/usb/a.boxe');
    host.willSave('/home/me/a.boxe');
    const saved = await platform.saveFile({ id: '/media/usb/a.boxe', name: 'a.boxe' }, 'x', 'a', FILTERS);
    expect(saved?.id).toBe('/home/me/a.boxe');
    expect(host.dialogs).toEqual(['save']);
  });

  it('Save As always asks; Export asks and writes without remembering', async () => {
    const { host, platform } = setup();
    host.willSave('/home/me/c.boxe', '/home/me/model.stl', null);
    expect((await platform.saveFileAs('again', 'x.boxe', FILTERS))?.name).toBe('c.boxe');
    await platform.exportFile('solid x', 'model.stl', 'model/stl');
    expect(host.text('/home/me/model.stl')).toBe('solid x');
    await platform.exportFile('solid y', 'model.stl', 'model/stl'); // cancelled: nothing written
    expect(host.text('/home/me/model.stl')).toBe('solid x');
    expect((await platform.recentFiles()).map((r) => r.name)).toEqual(['c.boxe']);
  });

  it('opens a recent file again, and gives null when it was deleted on disk', async () => {
    const { host, platform } = setup();
    host.put('/home/me/a.boxe', 'A');
    host.willOpen('/home/me/a.boxe');
    const ref = (await platform.openFile(FILTERS))!.ref;
    expect(toText((await platform.openRecent(ref))!.bytes)).toBe('A');
    host.files.delete('/home/me/a.boxe');
    expect(await platform.openRecent(ref)).toBeNull();
  });

  it('keeps the recent list newest first, without duplicates, trimmed to MAX_RECENT', async () => {
    const { host, platform } = setup();
    const paths = Array.from({ length: MAX_RECENT + 3 }, (_, i) => `/home/me/f${i}.boxe`);
    for (const p of paths) {
      host.put(p, '');
      host.willOpen(p);
      await platform.openFile(FILTERS);
    }
    host.willOpen(paths[5]!);
    await platform.openFile(FILTERS);
    const recent = await platform.recentFiles();
    expect(recent).toHaveLength(MAX_RECENT);
    expect(recent[0]!.id).toBe(paths[5]);
    expect(recent[1]!.id).toBe(paths.at(-1));
    expect(new Set(recent.map((r) => r.id)).size).toBe(MAX_RECENT);
  });

  it('ignores a damaged recent list', async () => {
    const { host, platform } = setup();
    host.put(`${DATA}/recent.json`, '{not json');
    expect(await platform.recentFiles()).toEqual([]);
    host.put(`${DATA}/recent.json`, JSON.stringify([{ id: '/a', name: 'a' }, { id: 3 }, null]));
    expect(await platform.recentFiles()).toEqual([{ id: '/a', name: 'a' }]);
  });

  it('names files from Windows and Unix paths', () => {
    expect(basename('C:\\Users\\me\\house.boxe')).toBe('house.boxe');
    expect(basename('/home/me/house.boxe')).toBe('house.boxe');
  });
});

describe('DesktopPlatform autosave, preferences and title', () => {
  const entry = (id: string, savedAt: number, name = id) => ({ id, text: `{"${id}":1}`, name, savedAt });

  it('writes one file per session in app data through a temporary file, replaces, lists newest first, clears', async () => {
    const { host, platform } = setup();
    expect(await platform.autosave.list()).toEqual([]);
    await platform.autosave.write(entry('a', 5));
    expect([...host.files.keys()].filter((f) => f.includes('/autosave/'))).toEqual([`${DATA}/autosave/a.json`]);
    await platform.autosave.write(entry('b', 9));
    await platform.autosave.write(entry('a', 7, 'a2')); // replaces its own copy
    expect((await platform.autosave.list()).map((e) => e.name)).toEqual(['b', 'a2']);
    expect(await platform.autosave.list()).toContainEqual(entry('a', 7, 'a2'));
    await platform.autosave.clear('a');
    expect((await platform.autosave.list()).map((e) => e.id)).toEqual(['b']);
    await platform.autosave.clear('gone'); // nothing to clear: no error
  });

  it('keeps the file a copy came from, and drops a damaged one', async () => {
    const { host, platform } = setup();
    const file = { ref: { id: '/home/me/house.boxe', name: 'house.boxe' }, hash: 'abc' };
    await platform.autosave.write({ ...entry('a', 5), file });
    expect(await platform.autosave.list()).toEqual([{ ...entry('a', 5), file }]);
    host.put(`${DATA}/autosave/a.json`, JSON.stringify({ ...entry('a', 5), file: { ref: { id: 7 } } }));
    expect(await platform.autosave.list()).toEqual([entry('a', 5)]);
  });

  it('ignores a temporary file left by a crash mid-write, and keeps the previous copy', async () => {
    const { host, platform } = setup();
    await platform.autosave.write(entry('a', 5));
    host.put(`${DATA}/autosave/a.json.tmp`, '{"id":"a","te'); // the crash cut this one short
    host.put(`${DATA}/autosave/b.json`, 'garbage');
    expect(await platform.autosave.list()).toEqual([entry('a', 5)]);
  });

  it('offers another session’s copy at the next start (crash recovery, at platform level)', async () => {
    const { host, platform } = setup();
    const crashed = new Autosave(
      platform,
      { serialize: () => '{"work":1}', name: () => 'house', dirty: () => true },
      undefined,
      undefined,
      'session-1',
    );
    await crashed.flush(); // then the app is killed
    expect(host.files.has(`${DATA}/autosave/session-1.json`)).toBe(true);

    const next = setup(); // a new start, the same disk
    next.host.files.clear();
    for (const [k, v] of host.files) next.host.files.set(k, v);
    for (const d of host.dirs) next.host.dirs.add(d);
    const restarted = new Autosave(
      next.platform,
      { serialize: () => '', name: () => 'Untitled', dirty: () => false },
      undefined,
      undefined,
      'session-2',
    );
    const offered: string[] = [];
    let restored = '';
    expect(
      await restarted.recover(
        async (e) => (offered.push(e.name), 'restore'),
        (e) => (restored = e.text),
      ),
    ).toBe('restored');
    expect(offered).toEqual(['house']);
    expect(restored).toBe('{"work":1}');
  });

  it('keeps preferences in the given store, and sets the window title', () => {
    const { host, platform, values } = setup();
    platform.prefs.set('boxelino.units', 'cm');
    expect(platform.prefs.get('boxelino.units')).toBe('cm');
    expect([...values.keys()]).toEqual(['boxelino.units']);
    platform.setTitle('• house — Boxelino');
    expect(host.titles).toEqual(['• house — Boxelino']);
  });
});

describe('DesktopPlatform close and external open', () => {
  function withDocument() {
    const t = setup();
    const model = new Model();
    const history = new History(model);
    const asked: string[] = [];
    let answer: 'save' | 'discard' | null = null;
    const loaded: string[] = [];
    const doc = new Document(t.platform, history, {
      serialize: () => '{"saved":1}',
      load: (text) => void loaded.push(text),
      reset: () => {},
      askSave: async (name) => (asked.push(name), answer),
      showError: () => {},
      changed: () => {},
    });
    doc.watchClose();
    const edit = () => history.run('Line', (e) => void addEdge(e, new Vector3(0, 0, 0), new Vector3(1000, 0, 0)));
    return { ...t, doc, asked, loaded, edit, answer: (a: typeof answer) => void (answer = a) };
  }

  it('closes a clean document at once, without asking', async () => {
    const t = withDocument();
    expect(await t.host.requestClose()).toBe(true);
    expect(t.asked).toEqual([]);
    expect(t.host.dialogs).toEqual([]);
  });

  it('holds the close while there are unsaved changes: cancel stays', async () => {
    const t = withDocument();
    t.edit();
    t.answer(null);
    expect(await t.host.requestClose()).toBe(false);
    expect(t.host.closed).toBe(false);
    expect(t.asked).toEqual(['Untitled']);
  });

  it('discard closes without writing anything', async () => {
    const t = withDocument();
    t.edit();
    t.answer('discard');
    expect(await t.host.requestClose()).toBe(true);
    expect([...t.host.files.keys()]).toEqual([]);
  });

  it('save writes the file, then closes; a cancelled save dialog stays', async () => {
    const t = withDocument();
    t.edit();
    t.answer('save');
    t.host.willSave(null);
    expect(await t.host.requestClose()).toBe(false);
    t.host.willSave('/home/me/kept.boxe');
    expect(await t.host.requestClose()).toBe(true);
    expect(t.host.text('/home/me/kept.boxe')).toBe('{"saved":1}');
  });

  it('without a settle, asks natively', async () => {
    const { host, platform } = setup();
    platform.confirmClose(() => true);
    host.willAsk(false, true);
    expect(await host.requestClose()).toBe(false);
    expect(await host.requestClose()).toBe(true);
    expect(host.dialogs).toEqual(['ask', 'ask']);
  });

  it('opens the file the app was started with, and files handed over later', async () => {
    const { host, platform } = setup();
    const opened: string[] = [];
    host.queueAtStart('/home/me/start.boxe');
    platform.onExternalOpen((ref) => opened.push(ref.id));
    await tick();
    expect(opened).toEqual(['/home/me/start.boxe']);
    host.handOver('C:\\Users\\me\\second.boxe');
    await tick();
    expect(opened).toEqual(['/home/me/start.boxe', 'C:\\Users\\me\\second.boxe']);
  });

  it('a handed-over file opens through the document, asking about unsaved changes first', async () => {
    const t = withDocument();
    t.host.put('/home/me/other.boxe', '{"other":1}');
    t.edit();
    t.answer(null);
    t.host.handOver('/home/me/other.boxe');
    await tick();
    await tick();
    expect(t.asked).toEqual(['Untitled']);
    expect(t.loaded).toEqual([]);
    t.answer('discard');
    t.host.handOver('/home/me/other.boxe');
    await tick();
    await tick();
    expect(t.loaded).toEqual(['{"other":1}']);
    expect(t.doc.name).toBe('other');
    expect((await t.platform.recentFiles())[0]!.id).toBe('/home/me/other.boxe');
  });
});

describe('DesktopPlatform native menu', () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  function withMenus() {
    const host = new FakeDesktopHost();
    const platform = new DesktopPlatform(host, { get: () => null, set: () => {} }, 5);
    const w = menuWorld();
    const changed = platform.showMenus(w.menus);
    return { host, platform, w, changed };
  }

  it('shows the app menus at once, and a click runs the right item', async () => {
    const { host, w } = withMenus();
    await wait(0);
    expect(host.menus).toHaveLength(1);
    expect(host.menus[0]!.map((s) => s.text)).toEqual(['File', 'Edit', 'View', 'Draw', 'Tools', 'Help']);
    host.click('File', 'Save');
    host.click('Draw', 'Rectangle');
    expect(w.ran).toEqual(['save', 'tool rectangle']);
  });

  it('rebuilds once per burst of changes, reading the states again', async () => {
    const { host, w, changed } = withMenus();
    await wait(0);
    expect(host.menuItem('Edit', 'Undo')!.enabled).toBe(false);
    w.state.canUndo = true;
    w.state.recent = [{ id: '/a', name: 'a.boxe' }];
    for (let i = 0; i < 20; i++) changed();
    await wait(30);
    expect(host.menus).toHaveLength(2);
    expect(host.menuItem('Edit', 'Undo')!.enabled).toBe(true);
    expect(host.submenu('File', 'Recent')).toMatchObject({ enabled: true, items: [{ text: 'a.boxe' }] });
    host.click('File', 'a.boxe');
    expect(w.ran).toEqual(['recent /a']);
  });

  it('rebuilds after a click, so a check mark follows', async () => {
    const { host } = withMenus();
    await wait(0);
    expect(host.menuItem('View', 'Grid')).toMatchObject({ checked: true });
    host.click('View', 'Grid');
    await wait(30);
    expect(host.menus).toHaveLength(2);
    expect(host.menuItem('View', 'Grid')).toMatchObject({ checked: false });
  });

  it('shows a remapped shortcut in the rebuilt menu', async () => {
    const { host, w, changed } = withMenus();
    await wait(0);
    expect(host.menuItem('File', 'Save')!.accelerator).toBe('CmdOrCtrl+S');
    w.keymap.assign('saveDocument', { key: 'w', ctrl: true });
    changed(); // App calls it from keymap.onChange
    await wait(30);
    expect(host.menuItem('File', 'Save')!.accelerator).toBe('CmdOrCtrl+W');
  });

  it('adds the app menu on macOS', async () => {
    const host = new FakeDesktopHost();
    host.macos = true;
    new DesktopPlatform(host, { get: () => null, set: () => {} }, 5).showMenus(menuWorld().menus);
    await wait(0);
    expect(host.menus[0]![0]!.text).toBe('Boxelino');
  });
});

describe('electronHost over the bridge', () => {
  /** A bridge that records calls and lets the test fire its events. */
  function fakeBridge() {
    const calls: unknown[][] = [];
    const handlers: { menu?: (id: string) => void; close?: () => Promise<boolean>; opened?: () => void } = {};
    const record =
      (name: string, result?: unknown) =>
      async (...args: unknown[]): Promise<never> => {
        calls.push([name, ...args]);
        return result as never;
      };
    const bridge: DesktopBridge = {
      appDataDir: record('appDataDir', '/data'),
      sep: '\\',
      pickOpen: record('pickOpen', null),
      pickSave: record('pickSave', null),
      ask: record('ask', true),
      readFile: record('readFile', new Uint8Array()),
      writeFile: record('writeFile'),
      exists: record('exists', false),
      rename: record('rename'),
      remove: record('remove'),
      mkdir: record('mkdir'),
      readDir: record('readDir', []),
      setTheme: record('setTheme', undefined),
      setMenu: record('setMenu'),
      onMenuClick: (h) => void (handlers.menu = h),
      onCloseRequested: (h) => void (handlers.close = h),
      takeOpenedFiles: record('takeOpenedFiles', []),
      onFileOpened: (h) => void (handlers.opened = h),
      updatesSupported: record('updatesSupported', false),
      updatesCheck: record('updatesCheck', { result: 'newest' }),
      updatesDownload: record('updatesDownload', { result: 'done' }),
      updatesCancel: record('updatesCancel'),
      updatesInstallOnQuit: record('updatesInstallOnQuit'),
      updatesQuitAndInstall: record('updatesQuitAndInstall'),
      onUpdateProgress: () => {},
    };
    return { bridge, calls, handlers };
  }
  const item = (id: string): NativeSubmenu => ({
    text: 'File',
    items: [{ kind: 'item', id, text: 'Save', enabled: true }],
  });

  it('joins with the system separator and sets the title through the page', async () => {
    const { bridge } = fakeBridge();
    const doc = { title: '' };
    const host = createElectronHost(bridge, doc);
    expect(await host.join('C:\\data', 'autosave', 'a.json')).toBe('C:\\data\\autosave\\a.json');
    host.setTitle('• box.boxe — Boxelino');
    expect(doc.title).toBe('• box.boxe — Boxelino');
  });

  it('runs a menu click from the current menu and drops one from a menu already replaced', async () => {
    const { bridge, calls, handlers } = fakeBridge();
    const host = createElectronHost(bridge, { title: '' });
    const clicked: string[] = [];
    await host.setMenu([item('0.0')], (id) => clicked.push(`old ${id}`));
    const sent = (calls.at(-1)![1] as NativeSubmenu[])[0]!.items[0] as { id: string };
    await host.setMenu([item('0.0')], (id) => clicked.push(`new ${id}`));
    handlers.menu!(sent.id); // a click on the first menu, arriving after the rebuild
    const current = ((calls.at(-1)![1] as NativeSubmenu[])[0]!.items[0] as { id: string }).id;
    handlers.menu!(current);
    expect(clicked).toEqual(['new 0.0']);
  });

  it("hands the document's close decision to the bridge as it is", () => {
    const { bridge, handlers } = fakeBridge();
    const mayClose = async () => true;
    createElectronHost(bridge, { title: '' }).onCloseRequested(mayClose);
    expect(handlers.close).toBe(mayClose);
  });
});

describe('DesktopPlatform theme', () => {
  it('passes the theme choice to the shell, end to end over the bridge', async () => {
    const { host, platform } = setup();
    platform.setTheme('dark');
    platform.setTheme('system');
    expect(host.themes).toEqual(['dark', 'system']);

    const calls: unknown[] = [];
    const bridge = { onMenuClick: () => {}, setTheme: async (s: string) => void calls.push(s), sep: '/' };
    await createElectronHost(bridge as unknown as DesktopBridge, { title: '' }).setTheme('light');
    expect(calls).toEqual(['light']);
  });
});

describe('DesktopPlatform saved textures', () => {
  const path = (id: string) => `${DATA}/textures/${id}.json`;

  it('keeps one file per texture in the app data folder, and replaces and removes them', async () => {
    const { host, platform } = setup();
    expect(await platform.savedTextures.list()).toEqual([]); // no folder yet
    await platform.savedTextures.write('a', '{"n":1}');
    await platform.savedTextures.write('b', '{"n":2}');
    expect(host.text(path('a'))).toBe('{"n":1}');
    expect([...host.files.keys()].filter((f) => f.includes('/textures/')).sort()).toEqual([path('a'), path('b')]);
    expect((await platform.savedTextures.list()).sort((x, y) => x.id.localeCompare(y.id))).toEqual([
      { id: 'a', text: '{"n":1}' },
      { id: 'b', text: '{"n":2}' },
    ]);

    await platform.savedTextures.write('a', '{"n":3}'); // replaces its own file
    expect(host.text(path('a'))).toBe('{"n":3}');
    expect([...host.files.keys()].some((f) => f.endsWith('.tmp'))).toBe(false); // no temporary file stays

    await platform.savedTextures.remove('a');
    await platform.savedTextures.remove('gone'); // nothing to remove: no error
    expect(host.files.has(path('a'))).toBe(false);
    expect(await platform.savedTextures.list()).toEqual([{ id: 'b', text: '{"n":2}' }]);
  });

  it('skips a leftover temporary file, an unreadable file and a name that is not an id', async () => {
    const { host, platform } = setup();
    await platform.savedTextures.write('good', 'ok');
    host.put(`${path('half')}.tmp`, 'cut o'); // a crash in the middle of a write
    host.put(`${DATA}/textures/not an id.json`, 'x');
    host.put(`${DATA}/textures/notes.txt`, 'x');
    host.put(path('locked'), 'x');
    const read = host.readFile.bind(host);
    host.readFile = async (p) => {
      if (p === path('locked')) throw new Error('not allowed');
      return read(p);
    };
    expect(await platform.savedTextures.list()).toEqual([{ id: 'good', text: 'ok' }]);
  });

  it('rejects a write the host refuses, and leaves the earlier text and no temporary file', async () => {
    const { host, platform } = setup();
    await platform.savedTextures.write('a', 'old');
    host.readOnly.add(`${path('a')}.tmp`);
    await expect(platform.savedTextures.write('a', 'new')).rejects.toThrow(/not allowed/);
    expect(host.text(path('a'))).toBe('old');
    expect([...host.files.keys()].some((f) => f.endsWith('.tmp'))).toBe(false);
  });

  it('removes the temporary file when the rename fails, and keeps the earlier text', async () => {
    const { host, platform } = setup();
    await platform.savedTextures.write('a', 'old');
    host.rename = async () => {
      throw new Error('disk full');
    };
    await expect(platform.savedTextures.write('a', 'new')).rejects.toThrow(/disk full/);
    expect(host.text(path('a'))).toBe('old');
    expect([...host.files.keys()].some((f) => f.endsWith('.tmp'))).toBe(false);
  });

  it('rejects a removal the host refuses, and keeps the texture', async () => {
    const { host, platform } = setup();
    await platform.savedTextures.write('a', 'text');
    host.remove = async () => {
      throw new Error('not allowed');
    };
    await expect(platform.savedTextures.remove('a')).rejects.toThrow(/not allowed/);
    expect(await platform.savedTextures.list()).toEqual([{ id: 'a', text: 'text' }]);
  });

  it('refuses an id that could leave the folder', async () => {
    const { host, platform } = setup();
    for (const id of ['', '../x', 'a/b', 'a\\b', 'a.json']) {
      await expect(platform.savedTextures.write(id, 'x')).rejects.toThrow(/Not a texture id/);
      await expect(platform.savedTextures.remove(id)).rejects.toThrow(/Not a texture id/);
    }
    expect([...host.files.keys()].filter((f) => f.includes('/textures/'))).toEqual([]);
  });
});
