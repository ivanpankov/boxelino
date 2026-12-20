import {
  type AutosaveEntry,
  DOWNLOAD_ID,
  type FileFilter,
  type FileRef,
  MAX_RECENT,
  type OpenedFile,
  type OpenOptions,
  type Platform,
  type Prefs,
  pushRecent,
  toBytes,
} from './Platform';
import { WebTextureStore } from './WebTextureStore';

/** The parts of the File System Access API this file uses (they are not in the standard DOM typings). */
interface FsaWritable {
  write(data: BufferSource | Blob | string): Promise<void>;
  close(): Promise<void>;
}
interface FsaHandle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<FsaWritable>;
  isSameEntry?(other: FsaHandle): Promise<boolean>;
  queryPermission?(descriptor: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission?(descriptor: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
}
interface FsaWindow {
  showOpenFilePicker?(options: { types?: FsaType[]; multiple?: boolean }): Promise<FsaHandle[]>;
  showSaveFilePicker?(options: { suggestedName?: string; types?: FsaType[] }): Promise<FsaHandle>;
}
interface FsaType {
  description: string;
  accept: Record<string, string[]>;
}

interface StoredHandle {
  ref: FileRef;
  handle: FsaHandle;
  usedAt: number;
}

const DB_NAME = 'boxelino';
const HANDLES = 'handles';
const AUTOSAVE = 'autosave';
/** The key a single autosave copy had before copies were kept per session. */
const LEGACY_AUTOSAVE_KEY = 'current';

/** Preferences in `localStorage`, tolerating storage being unavailable. The desktop platform uses them too (its webview keeps them between runs). */
export const localStoragePrefs: Prefs = {
  get: (key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key, value) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* not remembered */
    }
  },
};

/**
 * The browser platform. Uses the File System Access API where there is one (so Save writes
 * back to the same file), and an `<input type=file>` and a download link where there is not.
 * File handles and the autosave live in IndexedDB, preferences in `localStorage`, and saved textures in
 * an IndexedDB database of their own. Every storage call tolerates being unavailable (private windows,
 * blocked site data); only a saved texture's write and removal report it.
 */
export class WebPlatform implements Platform {
  private dbPromise: Promise<IDBDatabase> | null = null;

  readonly prefs: Prefs = localStoragePrefs;

  readonly savedTextures = new WebTextureStore();

  readonly autosave = {
    list: async (): Promise<AutosaveEntry[]> => {
      try {
        const all = ((await this.request(AUTOSAVE, 'readonly', (s) => s.getAll())) as Partial<AutosaveEntry>[]) ?? [];
        return all
          .filter((e): e is Omit<AutosaveEntry, 'id'> & { id?: string } => typeof e.text === 'string')
          .map((e) => ({ ...e, id: e.id ?? LEGACY_AUTOSAVE_KEY }))
          .sort((a, b) => b.savedAt - a.savedAt);
      } catch {
        return [];
      }
    },
    write: async (entry: AutosaveEntry): Promise<void> => {
      try {
        await this.request(AUTOSAVE, 'readwrite', (s) => s.put(entry, entry.id));
      } catch {
        /* the next change tries again */
      }
    },
    clear: async (id: string): Promise<void> => {
      try {
        await this.request(AUTOSAVE, 'readwrite', (s) => s.delete(id));
      } catch {
        /* nothing to clear */
      }
    },
  };

  // ------------------------------------------------------------------- files

  async openFile(filters: FileFilter[], { remember = true }: OpenOptions = {}): Promise<OpenedFile | null> {
    const fsa = this.fsa();
    if (fsa.showOpenFilePicker) {
      try {
        const [handle] = await fsa.showOpenFilePicker({ types: types(filters), multiple: false });
        if (!handle) return null;
        if (!remember) {
          const file = await handle.getFile();
          return { ref: { id: 'import', name: handle.name }, bytes: new Uint8Array(await file.arrayBuffer()) };
        }
        return await this.readHandle(handle);
      } catch (error) {
        if (isAbort(error)) return null;
        throw error;
      }
    }
    const file = await pickWithInput(filters);
    return file ? { ref: { id: 'upload', name: file.name }, bytes: new Uint8Array(await file.arrayBuffer()) } : null;
  }

  async openRecent(ref: FileRef): Promise<OpenedFile | null> {
    const stored = await this.stored(ref.id);
    if (!stored) return null;
    try {
      if (
        stored.handle.requestPermission &&
        (await stored.handle.requestPermission({ mode: 'readwrite' })) !== 'granted'
      )
        return null;
      return await this.readHandle(stored.handle, stored.ref);
    } catch {
      return null; // moved or deleted
    }
  }

  async saveFile(
    ref: FileRef | null,
    data: string | Uint8Array,
    suggestedName: string,
    filters: FileFilter[],
  ): Promise<FileRef | null> {
    const stored = ref ? await this.stored(ref.id) : null;
    if (stored) {
      try {
        if (
          stored.handle.requestPermission &&
          (await stored.handle.requestPermission({ mode: 'readwrite' })) !== 'granted'
        )
          return null;
        await write(stored.handle, data);
        await this.remember(stored.handle, stored.ref);
        return stored.ref;
      } catch (error) {
        if (isAbort(error)) return null;
        // The handle no longer works (the file was moved, or the write was refused): ask where instead.
        console.warn(`Boxelino: could not write to ${stored.ref.name}, so Save asks where.`, error);
      }
    }
    return this.saveFileAs(data, suggestedName, filters);
  }

  async saveFileAs(data: string | Uint8Array, suggestedName: string, filters: FileFilter[]): Promise<FileRef | null> {
    const fsa = this.fsa();
    if (fsa.showSaveFilePicker) {
      try {
        const handle = await fsa.showSaveFilePicker({ suggestedName, types: types(filters) });
        await write(handle, data);
        return await this.remember(handle);
      } catch (error) {
        if (isAbort(error)) return null;
        throw error;
      }
    }
    download(data, suggestedName, 'application/octet-stream');
    return { id: DOWNLOAD_ID, name: suggestedName };
  }

  async exportFile(data: string | Uint8Array, suggestedName: string, mime: string): Promise<void> {
    const fsa = this.fsa();
    if (fsa.showSaveFilePicker) {
      try {
        const extension = suggestedName.includes('.') ? suggestedName.slice(suggestedName.lastIndexOf('.')) : '';
        const handle = await fsa.showSaveFilePicker({
          suggestedName,
          ...(extension && {
            types: [{ description: extension.slice(1).toUpperCase(), accept: { [mime]: [extension] } }],
          }),
        });
        await write(handle, data);
        return;
      } catch (error) {
        if (isAbort(error)) return;
        throw error;
      }
    }
    download(data, suggestedName, mime);
  }

  async recentFiles(): Promise<FileRef[]> {
    try {
      const all = ((await this.request(HANDLES, 'readonly', (s) => s.getAll())) as StoredHandle[]) ?? [];
      return all
        .sort((a, b) => b.usedAt - a.usedAt)
        .slice(0, MAX_RECENT)
        .map((s) => s.ref);
    } catch {
      return [];
    }
  }

  // ------------------------------------------------------------------- window

  setTitle(title: string): void {
    document.title = title;
  }

  /** Browsers show only their own prompt, so `settle` is not used here. */
  confirmClose(isDirty: () => boolean): void {
    window.addEventListener('beforeunload', (event) => {
      if (!isDirty()) return;
      event.preventDefault();
      event.returnValue = ''; // the browser shows its own wording
    });
  }

  // ------------------------------------------------------------------ helpers

  private fsa(): FsaWindow {
    return window as unknown as FsaWindow;
  }

  private async readHandle(handle: FsaHandle, known?: FileRef): Promise<OpenedFile> {
    const file = await handle.getFile();
    const bytes = new Uint8Array(await file.arrayBuffer());
    return { ref: await this.remember(handle, known), bytes };
  }

  /**
   * Keeps a handle in IndexedDB so the file can be saved to again and listed as recent. Returns its
   * ref. Each step stands alone: a stored handle that cannot be compared, or a failed clean-up, must
   * not stop the file being kept, or every later Save would ask where.
   */
  private async remember(handle: FsaHandle, known?: FileRef): Promise<FileRef> {
    let ref: FileRef = known ?? (await this.sameFile(handle)) ?? { id: crypto.randomUUID(), name: handle.name };
    ref = { ...ref, name: handle.name };
    try {
      await this.request(HANDLES, 'readwrite', (s) =>
        s.put({ ref, handle, usedAt: Date.now() } satisfies StoredHandle, ref.id),
      );
    } catch (error) {
      // Without storage the file still opens and saves, but Save asks where next time.
      console.warn(`Boxelino: could not remember ${ref.name}, so the next Save asks where.`, error);
      return ref;
    }
    try {
      const keep = new Set(pushRecent(await this.recentFiles(), ref).map((r) => r.id));
      for (const s of await this.storedHandles())
        if (!keep.has(s.ref.id)) await this.request(HANDLES, 'readwrite', (store) => store.delete(s.ref.id));
    } catch {
      /* an old entry stays a little longer */
    }
    return ref;
  }

  /** The ref of a stored handle for the same file, so it keeps one place in the recent list. */
  private async sameFile(handle: FsaHandle): Promise<FileRef | null> {
    if (!handle.isSameEntry) return null;
    for (const other of await this.storedHandles()) {
      try {
        if (await handle.isSameEntry(other.handle)) return other.ref;
      } catch {
        /* a handle to a file that is gone, or cannot be compared: not this one */
      }
    }
    return null;
  }

  private async storedHandles(): Promise<StoredHandle[]> {
    try {
      return ((await this.request(HANDLES, 'readonly', (s) => s.getAll())) as StoredHandle[]) ?? [];
    } catch {
      return [];
    }
  }

  private async stored(id: string): Promise<StoredHandle | null> {
    try {
      return ((await this.request(HANDLES, 'readonly', (s) => s.get(id))) as StoredHandle | undefined) ?? null;
    } catch {
      return null;
    }
  }

  private db(): Promise<IDBDatabase> {
    this.dbPromise ??= new Promise((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore(HANDLES);
        open.result.createObjectStore(AUTOSAVE);
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    return this.dbPromise;
  }

  private async request<T>(
    store: string,
    mode: IDBTransactionMode,
    run: (s: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const request = run(tx.objectStore(store));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
}

/**
 * The pickers' file types. The MIME type is one no system knows, so Windows lists only the given
 * extensions: with `application/octet-stream` it added `.com`, `.exe` and `.bin`.
 */
function types(filters: FileFilter[]): FsaType[] {
  return filters.map((f) => ({ description: f.description, accept: { [PICKER_MIME]: f.extensions } }));
}

export const PICKER_MIME = 'application/x-boxelino';

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

async function write(handle: FsaHandle, data: string | Uint8Array): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(typeof data === 'string' ? data : (toBytes(data) as Uint8Array<ArrayBuffer>));
  await writable.close();
}

/** The fallback for browsers without the File System Access API: a download link. */
function download(data: string | Uint8Array, name: string, mime: string): void {
  const blob = new Blob([typeof data === 'string' ? data : (data as Uint8Array<ArrayBuffer>)], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The fallback for opening: a file input. Resolves to null when the dialog is dismissed. */
function pickWithInput(filters: FileFilter[]): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = filters.flatMap((f) => f.extensions).join(',');
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}
