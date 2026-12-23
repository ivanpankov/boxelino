import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';
import { createPlatform, inDesktop } from '../src/io/platform/select';
import { WebPlatform } from '../src/io/platform/WebPlatform';
import { MAX_RECENT, isSavedTextureId, pushRecent, toBytes, toText } from '../src/io/platform/Platform';
import { UnitSettings } from '../src/units/UnitSettings';
import { Keymap, commandsFor } from '../src/input/Keymap';
import { createTools } from '../src/tools/catalog';

const FILTERS = [{ description: 'Boxelino files', extensions: ['.boxe'] }];

describe('MemoryPlatform', () => {
  it('opens a scripted file and lists it as recent', async () => {
    const platform = new MemoryPlatform();
    const ref = platform.addFile('house.boxe', '{"a":1}');
    platform.willOpen(ref);
    const opened = await platform.openFile(FILTERS);
    expect(opened?.ref).toEqual(ref);
    expect(toText(opened!.bytes)).toBe('{"a":1}');
    expect(await platform.recentFiles()).toEqual([ref]);
    expect(await platform.openFile(FILTERS)).toBeNull(); // nothing queued: the person cancelled
    platform.willOpen(null);
    expect(await platform.openFile(FILTERS)).toBeNull();
  });

  it('saves back to the same file, and asks where when there is no file yet', async () => {
    const platform = new MemoryPlatform();
    const ref = platform.addFile('a.boxe', 'old');
    const same = await platform.saveFile(ref, 'new', 'a.boxe', FILTERS);
    expect(same).toEqual(ref);
    expect(platform.text(ref)).toBe('new');

    platform.willSave('b.boxe');
    const fresh = await platform.saveFile(null, 'data', 'untitled.boxe', FILTERS);
    expect(fresh).toMatchObject({ name: 'b.boxe' });
    expect(fresh!.id).not.toBe(ref.id);
    expect(platform.text(fresh!)).toBe('data');

    platform.willSave('c.boxe');
    const as = await platform.saveFileAs('again', 'x', FILTERS);
    expect(as!.name).toBe('c.boxe');
    expect(as!.id).not.toBe(fresh!.id);

    platform.willSave(null); // cancelled
    expect(await platform.saveFileAs('nothing', 'x', FILTERS)).toBeNull();
  });

  it('keeps recent files newest first, without duplicates, up to a limit', async () => {
    const platform = new MemoryPlatform();
    const refs = Array.from({ length: MAX_RECENT + 3 }, (_, i) => platform.addFile(`f${i}`, ''));
    for (const ref of refs) {
      platform.willOpen(ref);
      await platform.openFile(FILTERS);
    }
    platform.willOpen(refs[5]!);
    await platform.openFile(FILTERS); // opened again: moves to the front
    const recent = await platform.recentFiles();
    expect(recent).toHaveLength(MAX_RECENT);
    expect(recent[0]).toEqual(refs[5]);
    expect(new Set(recent.map((r) => r.id)).size).toBe(MAX_RECENT);
    expect(pushRecent([{ id: 'a', name: 'a' }], { id: 'b', name: 'b' }).map((r) => r.id)).toEqual(['b', 'a']);
  });

  it('does not list files opened with remember: false (imports) in Recent files', async () => {
    const platform = new MemoryPlatform();
    const doc = platform.addFile('house.boxe', '{}');
    const mesh = platform.addFile('chair.stl', 'solid');
    platform.willOpen(doc);
    await platform.openFile(FILTERS);
    platform.willOpen(mesh);
    expect((await platform.openFile(FILTERS, { remember: false }))?.ref.name).toBe('chair.stl');
    expect((await platform.recentFiles()).map((r) => r.name)).toEqual(['house.boxe']);
  });

  it('keeps saved textures: lists, writes, replaces and removes them, and rejects what cannot be done', async () => {
    const platform = new MemoryPlatform();
    const store = platform.savedTextures;
    expect(await store.list()).toEqual([]);
    await store.write('a', 'one');
    await store.write('b', 'two');
    await store.write('a', 'one again'); // replaces its own text
    expect(await store.list()).toEqual([
      { id: 'a', text: 'one again' },
      { id: 'b', text: 'two' },
    ]);
    await store.remove('a');
    await store.remove('gone'); // nothing to remove: no error
    expect(await store.list()).toEqual([{ id: 'b', text: 'two' }]);

    // A write or removal that fails rejects, leaves what was stored, and fails only that once.
    platform.willFailTexture('write');
    await expect(store.write('b', 'changed')).rejects.toThrow(/could not be saved/);
    expect(await store.list()).toEqual([{ id: 'b', text: 'two' }]);
    await store.write('b', 'changed');
    platform.willFailTexture('remove');
    await expect(store.remove('b')).rejects.toThrow(/could not be removed/);
    expect(await store.list()).toEqual([{ id: 'b', text: 'changed' }]);
    await store.remove('b');
    expect(await store.list()).toEqual([]);

    // An id that is not safe as a file name is refused by every platform.
    for (const id of ['', '../x', 'a/b', 'a b', 'a.json'])
      await expect(store.write(id, 'x')).rejects.toThrow(/Not a texture id/);
    expect(isSavedTextureId('0b0c7c7e-5d1e-4d0a-9c1a-2d7f3e4a5b6c')).toBe(true);
    expect(isSavedTextureId('a_b-C9')).toBe(true);
  });

  it('stores an autosave, preferences, titles, exports and the close guard', async () => {
    const platform = new MemoryPlatform();
    expect(await platform.autosave.list()).toEqual([]);
    await platform.autosave.write({ id: 'a', text: '{}', name: 'x', savedAt: 5 });
    await platform.autosave.write({ id: 'b', text: '{}', name: 'y', savedAt: 9 }); // another session
    await platform.autosave.write({ id: 'a', text: '{}', name: 'x2', savedAt: 7 }); // replaces its own copy
    expect((await platform.autosave.list()).map((e) => e.name)).toEqual(['y', 'x2']); // newest first
    await platform.autosave.clear('a');
    expect((await platform.autosave.list()).map((e) => e.id)).toEqual(['b']);

    expect(platform.prefs.get('k')).toBeNull();
    platform.prefs.set('k', 'v');
    expect(platform.prefs.get('k')).toBe('v');

    platform.setTitle('Untitled');
    expect(platform.titles).toEqual(['Untitled']);

    await platform.exportFile('solid x', 'model.stl', 'model/stl');
    expect(platform.exports[0]).toMatchObject({ name: 'model.stl', mime: 'model/stl' });
    expect(toBytes('é')).toHaveLength(2);

    let dirty = true;
    platform.confirmClose(() => dirty);
    expect(platform.closeGuard!()).toBe(true);
    dirty = false;
    expect(platform.closeGuard!()).toBe(false);
  });
});

describe('choosing the platform', () => {
  it('gives the web platform outside the desktop shell', async () => {
    expect(inDesktop({})).toBe(false);
    expect(await createPlatform({})).toBeInstanceOf(WebPlatform);
    expect(await createPlatform()).toBeInstanceOf(WebPlatform); // Node is not the desktop shell either
  });

  it('knows the desktop shell by the bridge its preload puts on the global object', () => {
    expect(inDesktop({ boxelinoDesktop: {} })).toBe(true);
    expect(inDesktop({ isTauri: true })).toBe(false);
  });
});

describe('unit preferences go through the platform', () => {
  it('are remembered for the next session and not written anywhere else', () => {
    const platform = new MemoryPlatform();
    const first = UnitSettings.load(platform.prefs);
    first.setUnit('cm');
    expect(UnitSettings.load(platform.prefs).unit).toBe('cm');
    expect([...platform.values.keys()]).toEqual(['boxelino.units']);
  });
});

/** Only `io/platform/` may touch the host's file, storage and download APIs. */
describe('keymap through the platform', () => {
  const commands = () => commandsFor(Object.values(createTools()).flat());

  it('a remap survives a reload: J activates Line, L does nothing, and the menus show J', () => {
    const platform = new MemoryPlatform();
    const before = new Keymap(commands(), platform.prefs);
    expect(before.assign('tool:line', { key: 'j' }).ok).toBe(true);

    // A reload: a new keymap from the same stored preferences.
    const after = new Keymap(commands(), platform.prefs);
    expect(after.lookup({ key: 'j' })).toBe('tool:line');
    expect(after.lookup({ key: 'l' })).toBeNull();
    expect(after.labelOf('tool:line')).toBe('J');
    // Only the change is stored, not the whole table.
    expect(JSON.parse(platform.prefs.get('boxelino.keymap')!)).toEqual({ 'tool:line': [{ key: 'j' }] });
  });

  it('a key taken from another command stays taken after a reload, and reset clears what is stored', () => {
    const platform = new MemoryPlatform();
    const keymap = new Keymap(commands(), platform.prefs);
    keymap.assign('tool:eraser', { key: 'l' });
    const reloaded = new Keymap(commands(), platform.prefs);
    expect(reloaded.lookup({ key: 'l' })).toBe('tool:eraser');
    expect(reloaded.keysOf('tool:line')).toEqual([]);
    reloaded.reset();
    expect(JSON.parse(platform.prefs.get('boxelino.keymap')!)).toEqual({});
    expect(new Keymap(commands(), platform.prefs).lookup({ key: 'l' })).toBe('tool:line');
  });

  it('ignores stored keys that are corrupt, unknown or not allowed', () => {
    const platform = new MemoryPlatform();
    platform.prefs.set(
      'boxelino.keymap',
      JSON.stringify({ 'tool:line': [{ key: '5' }, { key: 'j' }], 'tool:nope': [{ key: 'q' }], undo: 'x' }),
    );
    const keymap = new Keymap(commands(), platform.prefs);
    expect(keymap.keysOf('tool:line')).toEqual([{ key: 'j' }]);
    expect(keymap.lookup({ key: 'z', ctrl: true })).toBe('undo');
    platform.prefs.set('boxelino.keymap', '{not json');
    expect(new Keymap(commands(), platform.prefs).lookup({ key: 'l' })).toBe('tool:line');
  });
});

describe('platform boundary', () => {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (full.endsWith('.ts')) files.push(full);
    }
  };
  walk(join(import.meta.dirname, '../src'));
  const outside = files.filter((f) => !f.includes(`${join('src', 'io', 'platform')}`));
  const offenders = (pattern: RegExp) => outside.filter((f) => pattern.test(readFileSync(f, 'utf8')));

  it('has no File System Access API calls outside io/platform/', () => {
    expect(offenders(/showOpenFilePicker|showSaveFilePicker|showDirectoryPicker|createWritable/)).toEqual([]);
  });

  it('has no IndexedDB or web storage outside io/platform/', () => {
    expect(offenders(/indexedDB|localStorage|sessionStorage/)).toEqual([]);
  });

  it('has no download links or file inputs outside io/platform/', () => {
    expect(offenders(/createObjectURL|\.download\s*=|type\s*=\s*['"]file['"]/)).toEqual([]);
  });

  it('loads the Claude SDK only from the assistant adapter (type-only imports are erased)', () => {
    const runtimeImport = /^\s*import\s+(?!type\b)[^;]*from\s+['"]@anthropic-ai\/sdk/m;
    const users = files.filter((f) => runtimeImport.test(readFileSync(f, 'utf8')));
    expect(users.map((f) => f.slice(f.indexOf('src')))).toEqual([join('src', 'agent', 'anthropicStreamer.ts')]);
    expect(files.filter((f) => /import\(\s*['"]@anthropic-ai\/sdk/.test(readFileSync(f, 'utf8')))).toEqual([]);
  });

  it('opens WebSockets only in the bridge client', () => {
    // Comments may mention WebSockets; code may not, outside the one module.
    const code = (f: string) =>
      readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
    const users = files.filter((f) => /\bWebSocket\b/.test(code(f)));
    expect(users.map((f) => f.slice(f.indexOf('src')))).toEqual([join('src', 'agent', 'bridgeClient.ts')]);
  });

  it('makes network requests only in io/texturePacks.ts, which Get Textures… alone uses', () => {
    // Comments may mention fetch; code may not call it (or XMLHttpRequest, beacons or event sources), outside the one module.
    const code = (f: string) =>
      readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
    const network =
      /(?<![.\w])fetch\s*\(|\b(?:globalThis|window|self)\s*\.\s*fetch\b|\bXMLHttpRequest\b|\bsendBeacon\b|\bEventSource\b/;
    const users = files.filter((f) => network.test(code(f)));
    expect(users.map((f) => f.slice(f.indexOf('src')))).toEqual([join('src', 'io', 'texturePacks.ts')]);
  });

  it('reaches the desktop shell only through the bridge, in electronHost.ts', () => {
    const rel = (f: string) => f.slice(f.indexOf('src'));
    const platformDir = (name: string) => join('src', 'io', 'platform', name);
    // Nothing in the app imports Electron: the page has no Node, only the preload's bridge.
    const electron = /from\s+['"]electron['"]|import\(\s*['"]electron['"]|require\(\s*['"]electron['"]/;
    expect(files.filter((f) => electron.test(readFileSync(f, 'utf8'))).map(rel)).toEqual([]);
    // The bridge's global name is spelled once; select.ts checks it is there, electronHost.ts calls it.
    expect(files.filter((f) => readFileSync(f, 'utf8').includes('boxelinoDesktop')).map(rel)).toEqual([
      platformDir('desktopBridge.ts'),
    ]);
    const users = files.filter((f) => /\bBRIDGE_GLOBAL\b/.test(readFileSync(f, 'utf8'))).map(rel);
    expect(users.sort()).toEqual(
      [platformDir('desktopBridge.ts'), platformDir('electronHost.ts'), platformDir('select.ts')].sort(),
    );
  });

  it('actually scans the source tree', () => {
    expect(outside.length).toBeGreaterThan(50);
    expect(files.some((f) => f.endsWith('WebPlatform.ts'))).toBe(true);
  });
});
