import { type SavedTextureEntry, type SavedTextureStore, isSavedTextureId } from './Platform';

/**
 * The database that holds saved textures. It is a database of its own, not another store in `boxelino`,
 * which would need version 2: a tab running an earlier version keeps `boxelino` open at version 1 and
 * would hold up the upgrade, and with it the recent files and the autosave, until it was closed.
 */
export const TEXTURE_DB = 'boxelino-textures';
const STORE = 'textures';

/**
 * Saved textures in IndexedDB, for the browser. `list` tolerates storage being unavailable (private
 * windows, blocked site data) and gives an empty list; `write` and `remove` reject, so the person can be
 * told. A write is one transaction, so a failed one leaves the earlier text.
 */
export class WebTextureStore implements SavedTextureStore {
  private opened: Promise<IDBDatabase> | null = null;

  /** `factory` is where IndexedDB comes from; tests give one that has none. */
  constructor(private readonly factory: () => IDBFactory | undefined = () => globalThis.indexedDB) {}

  async list(): Promise<SavedTextureEntry[]> {
    try {
      const db = await this.open();
      return await new Promise<SavedTextureEntry[]>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const store = tx.objectStore(STORE);
        const keys = store.getAllKeys();
        const values = store.getAll();
        tx.oncomplete = () => {
          const entries: SavedTextureEntry[] = [];
          keys.result.forEach((key, i) => {
            const text: unknown = values.result[i];
            if (typeof key === 'string' && typeof text === 'string') entries.push({ id: key, text });
          });
          resolve(entries);
        };
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } catch {
      return [];
    }
  }

  async write(id: string, text: string): Promise<void> {
    await this.run(id, (store) => store.put(text, id));
  }

  async remove(id: string): Promise<void> {
    await this.run(id, (store) => store.delete(id));
  }

  private async run(id: string, act: (store: IDBObjectStore) => IDBRequest): Promise<void> {
    if (!isSavedTextureId(id)) throw new Error(`Not a texture id: ${id}`);
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      act(tx.objectStore(STORE));
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('The texture could not be stored.'));
    });
  }

  /** The connection, opened the first time and again after one that failed or was closed. */
  private open(): Promise<IDBDatabase> {
    if (this.opened) return this.opened;
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        const factory = this.factory();
        if (!factory) throw new Error('Site data is not available.');
        request = factory.open(TEXTURE_DB, 1);
      } catch (error) {
        reject(error);
        return;
      }
      request.onupgradeneeded = () => void request.result.createObjectStore(STORE);
      request.onsuccess = () => {
        const db = request.result;
        // Let go when a later version of this database wants to upgrade, or the browser closes it.
        const release = () => {
          db.close();
          if (this.opened === opening) this.opened = null;
        };
        db.onversionchange = release;
        db.onclose = () => {
          if (this.opened === opening) this.opened = null;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    });
    this.opened = opening;
    opening.catch(() => {
      if (this.opened === opening) this.opened = null; // try again next time
    });
    return opening;
  }
}
