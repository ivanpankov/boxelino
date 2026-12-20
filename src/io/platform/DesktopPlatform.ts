import type { ThemeSource } from '../../app/Theme';
import type { MenuDef } from '../../ui/MenuBar';
import { nativeMenu } from '../../ui/nativeMenu';
import type { DesktopHost } from './DesktopHost';
import {
  type AutosaveEntry,
  type AutosaveFile,
  type FileFilter,
  type FileRef,
  MAX_RECENT,
  type OpenedFile,
  type OpenOptions,
  type Platform,
  type Prefs,
  type SavedTextureEntry,
  type SavedTextureStore,
  isSavedTextureId,
  pushRecent,
  toBytes,
  toText,
} from './Platform';
import { localStoragePrefs } from './WebPlatform';
import type { UpdateService } from './updates';

const RECENT_FILE = 'recent.json';
const AUTOSAVE_DIR = 'autosave';
const TEXTURES_DIR = 'textures';
const TEMP = '.tmp';
/** How long the native menu waits after a change before it rebuilds, so a burst of changes rebuilds it once. */
export const MENU_REBUILD_MS = 50;

/**
 * The desktop platform. A `FileRef.id` is the file's absolute path, so Save writes back to it with no
 * dialog. The recent list, one autosave file per session and one file per saved texture live in the app
 * data folder; preferences stay in the webview's `localStorage`. Everything goes through a `DesktopHost`, the real one in
 * `electronHost.ts`.
 */
export class DesktopPlatform implements Platform {
  readonly prefs: Prefs;
  /** The host's update operations, when it has them. */
  readonly updates?: UpdateService;
  private dataDir: Promise<string> | null = null;

  constructor(
    private readonly host: DesktopHost,
    prefs: Prefs = localStoragePrefs,
    private readonly menuDelayMs = MENU_REBUILD_MS,
  ) {
    this.prefs = prefs;
    this.updates = host.updates;
  }

  // ------------------------------------------------------------------- files

  async openFile(filters: FileFilter[], { remember = true }: OpenOptions = {}): Promise<OpenedFile | null> {
    const path = await this.host.pickOpen(filters);
    if (path === null) return null;
    return this.read(path, remember);
  }

  async openRecent(ref: FileRef): Promise<OpenedFile | null> {
    try {
      if (!(await this.host.exists(ref.id))) return null;
      return await this.read(ref.id, true);
    } catch {
      return null; // not allowed or not readable any more
    }
  }

  async saveFile(
    ref: FileRef | null,
    data: string | Uint8Array,
    suggestedName: string,
    filters: FileFilter[],
  ): Promise<FileRef | null> {
    if (ref) {
      try {
        await this.host.writeFile(ref.id, toBytes(data));
        const saved = { id: ref.id, name: basename(ref.id) };
        await this.remember(saved);
        return saved;
      } catch {
        // Not writable any more (moved, read-only, outside the allowed files): ask where instead.
      }
    }
    return this.saveFileAs(data, suggestedName, filters);
  }

  async saveFileAs(data: string | Uint8Array, suggestedName: string, filters: FileFilter[]): Promise<FileRef | null> {
    const path = await this.host.pickSave(suggestedName, filters);
    if (path === null) return null;
    await this.host.writeFile(path, toBytes(data));
    const ref = { id: path, name: basename(path) };
    await this.remember(ref);
    return ref;
  }

  async exportFile(data: string | Uint8Array, suggestedName: string, _mime: string): Promise<void> {
    const dot = suggestedName.lastIndexOf('.');
    const extension = dot > 0 ? suggestedName.slice(dot) : '';
    const filters = extension ? [{ description: extension.slice(1).toUpperCase(), extensions: [extension] }] : [];
    const path = await this.host.pickSave(suggestedName, filters);
    if (path !== null) await this.host.writeFile(path, toBytes(data));
  }

  async recentFiles(): Promise<FileRef[]> {
    try {
      const path = await this.dataPath(RECENT_FILE);
      if (!(await this.host.exists(path))) return [];
      const list = JSON.parse(toText(await this.host.readFile(path))) as unknown;
      if (!Array.isArray(list)) return [];
      return list
        .filter((r): r is FileRef => typeof r?.id === 'string' && typeof r?.name === 'string')
        .map((r) => ({ id: r.id, name: r.name }))
        .slice(0, MAX_RECENT);
    } catch {
      return [];
    }
  }

  // ----------------------------------------------------------------- autosave

  readonly autosave = {
    list: async (): Promise<AutosaveEntry[]> => {
      try {
        const dir = await this.dataPath(AUTOSAVE_DIR);
        if (!(await this.host.exists(dir))) return [];
        const entries: AutosaveEntry[] = [];
        for (const name of await this.host.readDir(dir)) {
          if (!name.endsWith('.json')) continue; // a leftover temporary file from a crash mid-write
          try {
            const entry = JSON.parse(
              toText(await this.host.readFile(await this.host.join(dir, name))),
            ) as AutosaveEntry;
            if (typeof entry.id === 'string' && typeof entry.text === 'string' && typeof entry.savedAt === 'number')
              entries.push({
                id: entry.id,
                text: entry.text,
                name: String(entry.name ?? ''),
                savedAt: entry.savedAt,
                ...(isAutosaveFile(entry.file) && { file: entry.file }),
              });
          } catch {
            /* unreadable: skip it */
          }
        }
        return entries.sort((a, b) => b.savedAt - a.savedAt);
      } catch {
        return [];
      }
    },
    write: async (entry: AutosaveEntry): Promise<void> => {
      try {
        const dir = await this.dataPath(AUTOSAVE_DIR);
        await this.host.mkdir(dir);
        const path = await this.host.join(dir, autosaveName(entry.id));
        // A temporary file first, then a rename: a crash mid-write leaves the previous copy.
        await this.host.writeFile(path + TEMP, toBytes(JSON.stringify(entry)));
        await this.host.rename(path + TEMP, path);
      } catch {
        /* the next change tries again */
      }
    },
    clear: async (id: string): Promise<void> => {
      try {
        const path = await this.host.join(await this.dataPath(AUTOSAVE_DIR), autosaveName(id));
        if (await this.host.exists(path)) await this.host.remove(path);
      } catch {
        /* nothing to clear */
      }
    },
  };

  // ----------------------------------------------------------- saved textures

  /**
   * One `textures/<id>.json` per texture, so a save rewrites one file and a damaged one costs only
   * itself. Written as a temporary file and renamed, as the autosave is: an interrupted save leaves the
   * old file whole. Unlike the autosave, a failure rejects.
   */
  readonly savedTextures: SavedTextureStore = {
    list: async (): Promise<SavedTextureEntry[]> => {
      try {
        const dir = await this.dataPath(TEXTURES_DIR);
        if (!(await this.host.exists(dir))) return [];
        const entries: SavedTextureEntry[] = [];
        for (const name of await this.host.readDir(dir)) {
          if (!name.endsWith('.json')) continue; // a leftover temporary file from a crash mid-write
          const id = name.slice(0, -'.json'.length);
          if (!isSavedTextureId(id)) continue; // not one of ours, and `remove` would refuse it
          try {
            entries.push({ id, text: toText(await this.host.readFile(await this.host.join(dir, name))) });
          } catch {
            /* unreadable: skip it */
          }
        }
        return entries;
      } catch {
        return [];
      }
    },
    write: async (id, text) => {
      const path = await this.texturePath(id);
      await this.host.mkdir(await this.host.join(await this.appData(), TEXTURES_DIR));
      try {
        await this.host.writeFile(path + TEMP, toBytes(text));
        await this.host.rename(path + TEMP, path);
      } catch (error) {
        await this.host.remove(path + TEMP).catch(() => {}); // the old file, if any, is untouched
        throw error;
      }
    },
    remove: async (id) => {
      const path = await this.texturePath(id);
      if (await this.host.exists(path)) await this.host.remove(path);
    },
  };

  private async texturePath(id: string): Promise<string> {
    if (!isSavedTextureId(id)) throw new Error(`Not a texture id: ${id}`);
    return this.host.join(await this.appData(), TEXTURES_DIR, `${id}.json`);
  }

  // ------------------------------------------------------------------- window

  setTitle(title: string): void {
    this.host.setTitle(title);
  }

  setTheme(source: ThemeSource): void {
    // A refusal leaves the window in the system's theme; the page is themed either way.
    void this.host.setTheme(source).catch(() => {});
  }

  /** Holds the window's close while there are unsaved changes; `settle` (save / discard / cancel) decides. */
  confirmClose(isDirty: () => boolean, settle?: () => Promise<boolean>): void {
    this.host.onCloseRequested(async () => {
      if (!isDirty()) return true;
      return settle ? settle() : this.host.ask('There are unsaved changes. Close without saving?');
    });
  }

  /** Files from a double-click or the start-up argument, now and whenever the shell receives more. */
  onExternalOpen(open: (ref: FileRef) => void): void {
    const take = async () => {
      try {
        for (const path of await this.host.takeOpenedFiles()) open({ id: path, name: basename(path) });
      } catch {
        /* the shell had nothing to give */
      }
    };
    this.host.onFileOpened(() => void take());
    void take();
  }

  /**
   * The app's menus as the window's native menu bar. A click runs the item's own
   * `run`, then rebuilds, since the item may have changed a check mark. The returned function
   * rebuilds after `menuDelayMs` of quiet, reading every state again.
   */
  showMenus(menus: MenuDef[]): () => void {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let building = Promise.resolve();
    const rebuild = () => {
      building = building.then(async () => {
        try {
          const native = await nativeMenu(menus, { macos: this.host.macos });
          await this.host.setMenu(native.submenus, (id) => {
            native.actions.get(id)?.();
            changed();
          });
        } catch {
          /* the next change tries again */
        }
      });
    };
    const changed = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        rebuild();
      }, this.menuDelayMs);
    };
    rebuild();
    return changed;
  }

  // ------------------------------------------------------------------ helpers

  private async read(path: string, remember: boolean): Promise<OpenedFile> {
    const bytes = await this.host.readFile(path);
    const ref = { id: path, name: basename(path) };
    if (remember) await this.remember(ref);
    return { ref, bytes };
  }

  private async remember(ref: FileRef): Promise<void> {
    try {
      const list = pushRecent(await this.recentFiles(), ref);
      await this.host.mkdir(await this.appData());
      await this.host.writeFile(await this.dataPath(RECENT_FILE), toBytes(JSON.stringify(list)));
    } catch {
      /* the file still opens or saves; it is just not listed as recent */
    }
  }

  private appData(): Promise<string> {
    this.dataDir ??= this.host.appDataDir();
    return this.dataDir;
  }

  private async dataPath(name: string): Promise<string> {
    return this.host.join(await this.appData(), name);
  }
}

/** The desktop platform around the real host, over Electron's preload bridge. */
export async function createDesktopPlatform(): Promise<Platform> {
  const { createElectronHost } = await import('./electronHost');
  return new DesktopPlatform(createElectronHost());
}

/** The last part of a path, with either separator. */
export function basename(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}

/** Session ids are UUIDs; anything else is made safe as a file name. */
function autosaveName(id: string): string {
  return `${id.replace(/[^A-Za-z0-9_-]/g, '_')}.json`;
}

function isAutosaveFile(value: unknown): value is AutosaveFile {
  const file = value as Partial<AutosaveFile> | undefined;
  return typeof file?.hash === 'string' && typeof file.ref?.id === 'string' && typeof file.ref.name === 'string';
}
