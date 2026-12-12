import type { NativeItem, NativeSubmenu } from '../../ui/nativeMenu';
import type { DesktopHost } from './DesktopHost';
import { BRIDGE_GLOBAL, type DesktopBridge } from './desktopBridge';

/**
 * The real desktop host: `DesktopHost` over the bridge that Electron's preload puts on the page. The
 * only file that calls the bridge (tests/platform.test.ts); the main process does the work and checks
 * every path.
 */
export function createElectronHost(
  bridge: DesktopBridge = (globalThis as unknown as Record<string, DesktopBridge>)[BRIDGE_GLOBAL]!,
  doc: { title: string } = document,
): DesktopHost {
  // Item ids are positions, so a rebuilt menu reuses them. Each menu gets its own generation, and a
  // click from an older menu (sent before the new one replaced it) is dropped rather than run as
  // whatever item now sits at that position.
  let generation = 0;
  let onClick: (id: string) => void = () => {};
  bridge.onMenuClick((tagged) => {
    const at = tagged.indexOf(':');
    if (tagged.slice(0, at) === String(generation)) onClick(tagged.slice(at + 1));
  });

  return {
    appDataDir: () => bridge.appDataDir(),
    join: async (...parts) => parts.join(bridge.sep),

    pickOpen: (filters) => bridge.pickOpen(filters),
    pickSave: (suggestedName, filters) => bridge.pickSave(suggestedName, filters),
    ask: (message) => bridge.ask(message),

    readFile: (path) => bridge.readFile(path),
    writeFile: (path, bytes) => bridge.writeFile(path, bytes),
    exists: (path) => bridge.exists(path),
    rename: (from, to) => bridge.rename(from, to),
    remove: (path) => bridge.remove(path),
    mkdir: (path) => bridge.mkdir(path),
    readDir: (path) => bridge.readDir(path),

    // Electron's window follows the page title.
    setTitle: (title) => void (doc.title = title),
    macos: bridge.sep === '/' && /Mac/.test(globalThis.navigator?.userAgent ?? ''),
    setMenu: (submenus, click) => {
      generation++;
      onClick = click;
      return bridge.setMenu(tagIds(submenus, generation));
    },
    setTheme: (source) => bridge.setTheme(source),
    onCloseRequested: (mayClose) => bridge.onCloseRequested(mayClose),
    takeOpenedFiles: () => bridge.takeOpenedFiles(),
    onFileOpened: (handler) => bridge.onFileOpened(handler),
    updates: {
      supported: () => bridge.updatesSupported(),
      check: () => bridge.updatesCheck(),
      download: () => bridge.updatesDownload(),
      cancel: () => bridge.updatesCancel(),
      installOnQuit: () => bridge.updatesInstallOnQuit(),
      quitAndInstall: () => bridge.updatesQuitAndInstall(),
      onProgress: (handler) => bridge.onUpdateProgress(handler),
    },
  };
}

/** The menu with each clickable item's id prefixed by its generation (`3:0.5`). */
function tagIds(submenus: NativeSubmenu[], generation: number): NativeSubmenu[] {
  const tagged = <T extends { id: string }>(item: T): T => ({ ...item, id: `${generation}:${item.id}` });
  const tag = (item: NativeItem): NativeItem => {
    if (item.kind === 'submenu') return { ...item, items: item.items.map(tagged) };
    return item.kind === 'item' || item.kind === 'check' ? tagged(item) : item;
  };
  return submenus.map((s) => ({ text: s.text, items: s.items.map(tag) }));
}
