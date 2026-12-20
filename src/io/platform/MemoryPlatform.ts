import {
  type AutosaveEntry,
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
} from './Platform';

/**
 * A platform that lives in memory, for tests. Files are a map, and the pickers are
 * scripted: queue what the person "chooses" with `willOpen` and `willSave`.
 */
export class MemoryPlatform implements Platform {
  /** The files that exist, by id. */
  readonly files = new Map<string, { name: string; bytes: Uint8Array }>();
  /** Files written by `exportFile`, in order. */
  readonly exports: { name: string; mime: string; bytes: Uint8Array }[] = [];
  readonly titles: string[] = [];
  readonly values = new Map<string, string>();
  /** Set by `confirmClose`; call it to ask whether the window may close. */
  closeGuard: (() => boolean) | null = null;
  /** The `settle` passed to `confirmClose`; call it to play a close request that the host holds. */
  closeSettle: (() => Promise<boolean>) | null = null;
  /** Set by `onExternalOpen`; `handOver` calls it, as an operating system handing over a file would. */
  externalOpen: ((ref: FileRef) => void) | null = null;
  /** The filters of the last open picker. */
  openAsked: FileFilter[] | null = null;
  /** What the last "ask where to save" offered. */
  saveAsked: { suggestedName: string; filters: FileFilter[] } | null = null;
  private readonly autosaved = new Map<string, AutosaveEntry>();
  private recent: FileRef[] = [];
  private nextId = 1;
  private queuedOpen: string | null | undefined;
  private queuedSave: { name: string } | null | undefined;

  readonly prefs: Prefs = {
    get: (key) => this.values.get(key) ?? null,
    set: (key, value) => void this.values.set(key, value),
  };

  readonly autosave = {
    list: async () => [...this.autosaved.values()].map((e) => ({ ...e })).sort((a, b) => b.savedAt - a.savedAt),
    write: async (entry: AutosaveEntry) => {
      this.autosaved.set(entry.id, { ...entry });
    },
    clear: async (id: string) => {
      this.autosaved.delete(id);
    },
  };

  /** Saved textures by id (a replaced one keeps its place). */
  readonly textures = new Map<string, string>();
  private textureFailures: ('write' | 'remove')[] = [];

  /** The next `savedTextures.write` or `.remove` (as named) rejects, leaving what was stored as it was. */
  willFailTexture(operation: 'write' | 'remove'): void {
    this.textureFailures.push(operation);
  }

  readonly savedTextures: SavedTextureStore = {
    list: async (): Promise<SavedTextureEntry[]> => [...this.textures].map(([id, text]) => ({ id, text })),
    write: async (id, text) => {
      this.checkTexture('write', id);
      this.textures.set(id, text);
    },
    remove: async (id) => {
      this.checkTexture('remove', id);
      this.textures.delete(id);
    },
  };

  private checkTexture(operation: 'write' | 'remove', id: string): void {
    if (!isSavedTextureId(id)) throw new Error(`Not a texture id: ${id}`);
    const at = this.textureFailures.indexOf(operation);
    if (at >= 0) {
      this.textureFailures.splice(at, 1);
      throw new Error(`The texture could not be ${operation === 'write' ? 'saved' : 'removed'}.`);
    }
  }

  /** Creates a file and returns its ref, as if it was already on disk. */
  addFile(name: string, data: string | Uint8Array): FileRef {
    const ref = { id: `file-${this.nextId++}`, name };
    this.files.set(ref.id, { name, bytes: toBytes(data) });
    return ref;
  }

  /** The next `openFile` returns this file; null makes it cancel. */
  willOpen(ref: FileRef | null): void {
    this.queuedOpen = ref?.id ?? null;
  }

  /** The next "ask where to save" picks this name; null cancels. */
  willSave(name: string | null): void {
    this.queuedSave = name === null ? null : { name };
  }

  text(ref: FileRef): string {
    return new TextDecoder().decode(this.files.get(ref.id)!.bytes);
  }

  async openFile(filters: FileFilter[], options: OpenOptions = {}): Promise<OpenedFile | null> {
    this.openAsked = filters;
    const id = this.queuedOpen;
    this.queuedOpen = undefined;
    return id ? this.read(id, options.remember ?? true) : null;
  }

  async openRecent(ref: FileRef): Promise<OpenedFile | null> {
    return this.files.has(ref.id) ? this.read(ref.id) : null;
  }

  async saveFile(
    ref: FileRef | null,
    data: string | Uint8Array,
    suggestedName: string,
    filters: FileFilter[],
  ): Promise<FileRef | null> {
    if (ref && this.files.has(ref.id)) {
      this.files.set(ref.id, { name: ref.name, bytes: toBytes(data) });
      this.touch(ref);
      return ref;
    }
    return this.saveFileAs(data, suggestedName, filters);
  }

  async saveFileAs(data: string | Uint8Array, suggestedName: string, filters: FileFilter[]): Promise<FileRef | null> {
    this.saveAsked = { suggestedName, filters };
    const choice = this.queuedSave;
    this.queuedSave = undefined;
    if (choice === null) return null;
    const ref = this.addFile(choice?.name ?? suggestedName, data);
    this.touch(ref);
    return ref;
  }

  async exportFile(data: string | Uint8Array, suggestedName: string, mime: string): Promise<void> {
    this.exports.push({ name: suggestedName, mime, bytes: toBytes(data) });
  }

  async recentFiles(): Promise<FileRef[]> {
    return this.recent.slice(0, MAX_RECENT);
  }

  setTitle(title: string): void {
    this.titles.push(title);
  }

  confirmClose(isDirty: () => boolean, settle?: () => Promise<boolean>): void {
    this.closeGuard = isDirty;
    this.closeSettle = settle ?? null;
  }

  onExternalOpen(open: (ref: FileRef) => void): void {
    this.externalOpen = open;
  }

  /** The operating system hands the app `ref` (a double-click on the file, for example). */
  handOver(ref: FileRef): void {
    this.externalOpen?.(ref);
  }

  private read(id: string, remember = true): OpenedFile {
    const file = this.files.get(id)!;
    const ref = { id, name: file.name };
    if (remember) this.touch(ref);
    return { ref, bytes: file.bytes };
  }

  private touch(ref: FileRef): void {
    this.recent = pushRecent(this.recent, ref);
  }
}
