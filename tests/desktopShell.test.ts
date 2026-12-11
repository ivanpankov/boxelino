import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Allowlist } from '../electron/allowlist';
import { createBridge } from '../electron/bridge';
import { EVENTS, INVOKE } from '../electron/channels';
import { type HandlerDeps, type Sender, createHandlers } from '../electron/handlers';
import { type NativeTheme, WINDOW_BACKGROUND, applyThemeSource, windowBackground } from '../electron/theme';
import { EXTENSION } from '../src/app/Document';
import { DesktopPlatform } from '../src/io/platform/DesktopPlatform';
import { toText } from '../src/io/platform/Platform';
import type { DesktopBridge } from '../src/io/platform/desktopBridge';
import { createElectronHost } from '../src/io/platform/electronHost';
import type { NativeSubmenu } from '../src/ui/nativeMenu';

/**
 * The main process's handlers and the preload's bridge, in Node on a real temporary folder, with
 * scripted dialogs.
 */
const APP: Sender = { url: 'app://boxelino/index.html', isMainFrame: true };
const FILTERS = [{ description: 'Boxelino files', extensions: ['.boxe'] }];

let root: string;
let home: string;
let opens: (string | null)[];
let saves: (string | null)[];
let menus: NativeSubmenu[][];
let closeCalls: string[];

async function shell(extra: Partial<HandlerDeps> = {}) {
  const allowlist = await Allowlist.load(
    join(root, 'userData', 'app-data'),
    join(root, 'userData', 'allowed-paths.json'),
    {
      caseInsensitive: false,
    },
  );
  const handlers = createHandlers({
    allowlist,
    dialogs: {
      open: async () => opens.shift() ?? null,
      save: async () => saves.shift() ?? null,
      ask: async (message) => message.startsWith('Yes'),
    },
    setMenu: (submenus) => void menus.push(submenus),
    setTheme: () => {},
    holdClose: () => void closeCalls.push('hold'),
    closeAnswer: (close) => void closeCalls.push(`answer ${close}`),
    takeOpenedFiles: () => ['/x.boxe'],
    ...extra,
  });
  const call = (channel: string, ...args: unknown[]) => handlers.handle(channel, APP, args);
  return { allowlist, handlers, call };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'boxelino-shell-'));
  home = join(root, 'home');
  mkdirSync(join(root, 'userData', 'app-data'), { recursive: true });
  mkdirSync(home);
  writeFileSync(join(home, 'house.boxe'), 'house');
  writeFileSync(join(home, 'secret.txt'), 'secret');
  opens = [];
  saves = [];
  menus = [];
  closeCalls = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('desktop shell handlers', () => {
  it('grants the path picked in the Open dialog, which can then be read', async () => {
    const { call } = await shell();
    const house = join(home, 'house.boxe');
    await expect(call(INVOKE.readFile, house)).rejects.toThrow('Not allowed');
    opens.push(house);
    expect(await call(INVOKE.pickOpen, FILTERS)).toBe(house);
    expect(toText((await call(INVOKE.readFile, house)) as Uint8Array)).toBe('house');
  });

  it('gives null for a cancelled dialog and grants nothing', async () => {
    const { call, allowlist } = await shell();
    expect(await call(INVOKE.pickOpen, FILTERS)).toBeNull();
    expect(await call(INVOKE.pickSave, 'a.boxe', FILTERS)).toBeNull();
    await expect(allowlist.check(join(home, 'a.boxe'))).rejects.toThrow('Not allowed');
  });

  it('refuses every file operation on a path that was not allowed', async () => {
    const { call } = await shell();
    const secret = join(home, 'secret.txt');
    for (const [channel, args] of [
      [INVOKE.readFile, [secret]],
      [INVOKE.writeFile, [secret, new Uint8Array([1])]],
      [INVOKE.exists, [secret]],
      [INVOKE.remove, [secret]],
      [INVOKE.mkdir, [home]],
      [INVOKE.readDir, [home]],
    ] as const) {
      await expect(call(channel, ...args), channel).rejects.toThrow('Not allowed');
    }
    expect(readFileSync(secret, 'utf8')).toBe('secret');
  });

  it('renames only when both sides are allowed', async () => {
    const { call } = await shell();
    const data = join(root, 'userData', 'app-data');
    writeFileSync(join(data, 'a.tmp'), 'x');
    await expect(call(INVOKE.rename, join(data, 'a.tmp'), join(home, 'stolen.txt'))).rejects.toThrow('Not allowed');
    await expect(call(INVOKE.rename, join(home, 'secret.txt'), join(data, 'b'))).rejects.toThrow('Not allowed');
    await call(INVOKE.rename, join(data, 'a.tmp'), join(data, 'a.json'));
    expect(readFileSync(join(data, 'a.json'), 'utf8')).toBe('x');
  });

  it('lists only files, inside the app data folder', async () => {
    const { call } = await shell();
    const data = join(root, 'userData', 'app-data');
    await call(INVOKE.mkdir, join(data, 'autosave', 'deep'));
    writeFileSync(join(data, 'autosave', 's1.json'), '{}');
    expect(await call(INVOKE.readDir, join(data, 'autosave'))).toEqual(['s1.json']);
    expect(await call(INVOKE.appDataDir)).toBe(data);
  });

  it('refuses calls from another frame or page, and unknown channels', async () => {
    const { handlers } = await shell();
    await expect(handlers.handle(INVOKE.appDataDir, { url: APP.url, isMainFrame: false }, [])).rejects.toThrow(
      'Refused',
    );
    await expect(
      handlers.handle(INVOKE.appDataDir, { url: 'https://evil.example/', isMainFrame: true }, []),
    ).rejects.toThrow('Refused');
    await expect(
      handlers.handle(INVOKE.appDataDir, { url: 'file:///index.html', isMainFrame: true }, []),
    ).rejects.toThrow('Refused');
    await expect(handlers.handle('desktop:shell', APP, [])).rejects.toThrow('Unknown channel');
  });

  it('checks arguments: bytes must be bytes, and the menu must be well formed', async () => {
    const { call } = await shell();
    const file = join(root, 'userData', 'app-data', 'x.json');
    await expect(call(INVOKE.writeFile, file, 'text')).rejects.toThrow('Expected bytes');
    await expect(call(INVOKE.readFile, 42)).rejects.toThrow('Expected a string');
    await expect(call(INVOKE.setMenu, [{ text: 'File', items: [{ kind: 'eval', code: 'x' }] }])).rejects.toThrow(
      'Malformed menu',
    );
    await call(INVOKE.setMenu, [
      { text: 'File', items: [{ kind: 'item', id: '1:0.0', text: 'Save', enabled: true, extra: 1 }] },
    ]);
    expect(menus).toEqual([[{ text: 'File', items: [{ kind: 'item', id: '1:0.0', text: 'Save', enabled: true }] }]]);
  });

  it('passes close and opened-file calls to the shell', async () => {
    const { call } = await shell();
    await call(INVOKE.holdClose);
    await call(INVOKE.closeAnswer, true);
    await call(INVOKE.closeAnswer, 'yes'); // only `true` closes
    expect(closeCalls).toEqual(['hold', 'answer true', 'answer false']);
    expect(await call(INVOKE.takeOpenedFiles)).toEqual(['/x.boxe']);
  });
});

describe('a submenu in the page’s menu', () => {
  const item = { kind: 'item', id: '1:0.2', text: 'house.boxe', enabled: true };
  const withRecent = (items: unknown) => [
    { text: 'File', items: [{ kind: 'submenu', text: 'Recent', enabled: true, items }] },
  ];

  it('is taken when it holds items, a long file name included, and also when empty', async () => {
    const { call } = await shell();
    const long = { ...item, text: `${'n'.repeat(246)}.boxe` };
    await call(INVOKE.setMenu, withRecent([item, long]));
    await call(INVOKE.setMenu, [
      { text: 'File', items: [{ kind: 'submenu', text: 'Recent', enabled: false, items: [] }] },
    ]);
    expect(menus[0]).toEqual(withRecent([item, long]));
    expect(menus).toHaveLength(2);
  });

  it('is refused with anything else in it, with a bad field, or with too many items', async () => {
    const { call } = await shell();
    const bad = [
      [withRecent([item])[0]!.items[0]], // a submenu inside it
      [{ kind: 'separator' }],
      [{ kind: 'check', id: '1:0.2', text: 'x', enabled: true, checked: true }],
      [{ kind: 'system', item: 'Quit' }],
      [{ ...item, text: 7 }],
      [{ ...item, text: 'n'.repeat(301) }],
      [{ ...item, id: 'i'.repeat(41) }],
      [{ ...item, enabled: 'yes' }],
      [null],
      Array.from({ length: 201 }, () => item),
      'house.boxe',
      undefined,
    ];
    for (const items of bad) await expect(call(INVOKE.setMenu, withRecent(items))).rejects.toThrow('Malformed menu');
    await expect(
      call(INVOKE.setMenu, [{ text: 'File', items: [{ kind: 'submenu', text: 'Recent', items: [] }] }]),
    ).rejects.toThrow('Malformed menu');
    expect(menus).toEqual([]);
  });
});

describe('a click in a native submenu, through the Electron host', () => {
  it('arrives with the item’s id, and not when it comes from a menu since replaced', async () => {
    let click: (id: string) => void = () => {};
    const sent: NativeSubmenu[][] = [];
    const bridge = {
      sep: '/',
      onMenuClick: (handler: (id: string) => void) => void (click = handler),
      setMenu: async (submenus: NativeSubmenu[]) => void sent.push(submenus),
    } as unknown as DesktopBridge;
    const host = createElectronHost(bridge, { title: '' });
    const menu = (name: string): NativeSubmenu[] => [
      {
        text: 'File',
        items: [
          {
            kind: 'submenu',
            text: 'Recent',
            enabled: true,
            items: [{ kind: 'item', id: '0.2', text: name, enabled: true }],
          },
        ],
      },
    ];
    const ran: string[] = [];
    const idIn = (submenus: NativeSubmenu[]) => {
      const entry = submenus[0]!.items[0]!;
      return entry.kind === 'submenu' ? entry.items[0]!.id : '';
    };
    await host.setMenu(menu('a.boxe'), (id) => ran.push(`a ${id}`));
    const old = idIn(sent[0]!);
    click(old);
    await host.setMenu(menu('b.boxe'), (id) => ran.push(`b ${id}`));
    click(old); // sent before the new menu replaced it
    click(idIn(sent[1]!));
    expect(idIn(sent[1]!)).not.toBe(old);
    expect(ran).toEqual(['a 0.2', 'b 0.2']);
  });
});

describe('the preload bridge over the handlers', () => {
  /** The bridge wired straight to the handlers, as IPC wires them in the app, with main-to-page messages. */
  async function wired() {
    const s = await shell();
    const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
    const bridge = createBridge(
      (channel, ...args) => s.handlers.handle(channel, APP, args),
      (channel, listener) => listeners.set(channel, [...(listeners.get(channel) ?? []), listener]),
      'linux',
    );
    const emit = (channel: string, ...args: unknown[]) => listeners.get(channel)?.forEach((l) => l(...args));
    return { ...s, bridge, emit };
  }

  it('saves in place and reopens, end to end: DesktopPlatform → electronHost → bridge → handlers → disk', async () => {
    const { bridge } = await wired();
    const platform = new DesktopPlatform(createElectronHost(bridge, { title: '' }), { get: () => null, set: () => {} });
    const house = join(home, 'house.boxe');
    opens.push(house);
    const opened = await platform.openFile(FILTERS);
    expect(opened?.ref).toEqual({ id: house, name: 'house.boxe' });
    expect(toText(opened!.bytes)).toBe('house');

    expect(await platform.saveFile(opened!.ref, 'edited', 'house.boxe', FILTERS)).toEqual(opened!.ref);
    expect(readFileSync(house, 'utf8')).toBe('edited'); // the same file, no dialog
    expect(opens).toEqual([]);
    expect(await platform.recentFiles()).toEqual([opened!.ref]); // recent list in app data
    expect(toText((await platform.openRecent(opened!.ref))!.bytes)).toBe('edited');
  });

  it('asks where to save when the file cannot be written, and grants the new place', async () => {
    const { bridge } = await wired();
    const platform = new DesktopPlatform(createElectronHost(bridge, { title: '' }), { get: () => null, set: () => {} });
    const elsewhere = join(home, 'copy.boxe');
    saves.push(elsewhere);
    // A reference to a file this run never allowed (as a stale recent entry would be).
    const ref = { id: join(home, 'secret.txt'), name: 'secret.txt' };
    expect(await platform.saveFile(ref, 'model', 'copy.boxe', FILTERS)).toEqual({
      id: elsewhere,
      name: 'copy.boxe',
    });
    expect(readFileSync(elsewhere, 'utf8')).toBe('model');
    expect(readFileSync(join(home, 'secret.txt'), 'utf8')).toBe('secret');
  });

  it("answers a close request with the document's decision, and keeps the window when it throws", async () => {
    const { bridge, emit } = await wired();
    const answers = [true, false];
    let fail = false;
    bridge.onCloseRequested(async () => {
      if (fail) throw new Error('save failed');
      return answers.shift()!;
    });
    const tick = () => new Promise((r) => setTimeout(r, 0));
    await tick();
    emit(EVENTS.closeRequested);
    await tick();
    emit(EVENTS.closeRequested);
    await tick();
    fail = true;
    emit(EVENTS.closeRequested);
    await tick();
    expect(closeCalls).toEqual(['hold', 'answer true', 'answer false', 'answer false']);
  });

  it('delivers menu clicks and opened-file notices to the page', async () => {
    const { bridge, emit } = await wired();
    const seen: string[] = [];
    bridge.onMenuClick((id) => seen.push(`menu ${id}`));
    bridge.onFileOpened(() => seen.push('opened'));
    emit(EVENTS.menuClick, '2:0.1');
    emit(EVENTS.fileOpened);
    expect(seen).toEqual(['menu 2:0.1', 'opened']);
    expect(bridge.sep).toBe('/');
    expect(
      createBridge(
        async () => {},
        () => {},
        'win32',
      ).sep,
    ).toBe('\\');
  });
});

describe('the window follows the theme', () => {
  /** Electron's `nativeTheme` and window, on a system whose setting is `systemDark`. */
  function fakeWindow(systemDark: boolean) {
    const sources: string[] = [];
    const backgrounds: string[] = [];
    let source: NativeTheme['themeSource'] = 'system';
    const native: NativeTheme = {
      get themeSource() {
        return source;
      },
      set themeSource(next) {
        sources.push((source = next));
      },
      get shouldUseDarkColors() {
        return source === 'system' ? systemDark : source === 'dark';
      },
    };
    const window = { setBackgroundColor: (color: string) => void backgrounds.push(color) };
    return { native, window, sources, backgrounds };
  }

  it('takes each theme choice to themeSource and the background colour', async () => {
    const fake = fakeWindow(true);
    const { call } = await shell({ setTheme: (source) => applyThemeSource(fake.native, fake.window, source) });
    for (const source of ['light', 'dark', 'system']) await call(INVOKE.setTheme, source);
    expect(fake.sources).toEqual(['light', 'dark', 'system']);
    expect(fake.backgrounds).toEqual([WINDOW_BACKGROUND.light, WINDOW_BACKGROUND.dark, WINDOW_BACKGROUND.dark]);
  });

  it('refuses any other value, and any other sender', async () => {
    const fake = fakeWindow(false);
    const { call, handlers } = await shell({
      setTheme: (source) => applyThemeSource(fake.native, fake.window, source),
    });
    for (const bad of ['sepia', 'Dark', '', 1, null, undefined, { source: 'dark' }, ['dark']])
      await expect(call(INVOKE.setTheme, bad), String(bad)).rejects.toThrow('Expected a theme');
    await expect(
      handlers.handle(INVOKE.setTheme, { url: 'https://example.com/', isMainFrame: true }, ['dark']),
    ).rejects.toThrow('Refused');
    expect([fake.sources, fake.backgrounds]).toEqual([[], []]);
  });

  it("starts the window in the page's background for the system's theme", () => {
    const css = readFileSync(join(__dirname, '../src/style.css'), 'utf8');
    const light = /:root \{[^}]*?--bg: (#[0-9a-f]{6});/.exec(css)![1];
    const dark = /:root\[data-theme='dark'\] \{[^}]*?--bg: (#[0-9a-f]{6});/.exec(css)![1];
    expect([windowBackground(false), windowBackground(true)]).toEqual([light, dark]);
  });
});

describe('the installers’ file associations', () => {
  /** The entries under `fileAssociations`, read without a YAML library: a flat list of plain values. */
  function associations(): Record<string, string>[] {
    const yaml = readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const block = /^fileAssociations:\n((?:[ -].*\n)+)/m.exec(yaml)![1]!;
    return block
      .split(/^ {2}- /m)
      .slice(1)
      .map((entry) => Object.fromEntries([...entry.matchAll(/^ *(\w+): (.+)$/gm)].map((m) => [m[1]!, m[2]!])));
  }

  it('register the extension files get, and no other', () => {
    expect(associations().map((a) => [`.${a['ext']}`, a['name'], a['mimeType'], a['role']])).toEqual([
      [EXTENSION, 'Boxelino model', 'application/x-boxelino', 'Editor'],
    ]);
  });
});
