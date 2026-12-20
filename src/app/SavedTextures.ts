import { sameLook } from '../core/ops/textureMaterial';
import type { SavedTextureStore } from '../io/platform/Platform';
import {
  type SavedMaterial,
  type SavedTexture,
  readSavedTexture,
  writeSavedTexture,
} from '../io/savedTextureFormat';
import { freeName } from '../textures/imageFile';

/** One texture in My Textures: its id in storage, when it was first saved, and the material. */
export interface SavedEntry extends SavedTexture {
  id: string;
}

/** What the person decides when saving under a name that is already taken. */
export type NameClash = 'replace' | 'keep' | 'cancel';

export type SaveResult =
  /** Added, under its own name or, after Keep both, the lowest free number after it. */
  | { status: 'saved'; entry: SavedEntry }
  /** Put in the place of the texture with its name. */
  | { status: 'replaced'; entry: SavedEntry }
  /** The same texture was there under the same name; nothing was added. */
  | { status: 'already'; entry: SavedEntry }
  | { status: 'cancelled' };

/** What `remove` did: the ids gone from storage, and those that could not be removed. */
export interface RemoveResult {
  removed: string[];
  failed: string[];
}

interface Held {
  entry: SavedEntry;
  /** The text in storage, to tell whether a re-read found a change. */
  text: string;
}

/**
 * My Textures: the textures the person saved, over the platform's store. The list is held in memory
 * and follows storage: it changes only after a write or removal succeeded, and `load` reads it again
 * (so a texture saved in another tab shows). Entries that cannot be read are left out and left in
 * storage, for a version that can. Operations run one after another, so two quick saves cannot both
 * pass the check that a texture is already there.
 */
export class SavedTextures {
  private held = new Map<string, Held>();
  private readonly listeners = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly now: () => number;
  private readonly newId: () => string;

  constructor(
    private readonly store: SavedTextureStore,
    options: { now?: () => number; newId?: () => string } = {},
  ) {
    this.now = options.now ?? Date.now;
    this.newId = options.newId ?? (() => crypto.randomUUID());
  }

  /** The saved textures, in the order they were first saved: a replaced one keeps its place. */
  list(): SavedEntry[] {
    return [...this.held.values()]
      .map((h) => h.entry)
      .sort((a, b) => a.savedAt - b.savedAt || a.id.localeCompare(b.id));
  }

  /** Calls `listener` whenever the list changes. Returns the function that stops it. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** Reads storage again. */
  load(): Promise<void> {
    return this.run(() => this.reload());
  }

  /**
   * Keeps a copy of `material`. When the same texture is already saved under its name, nothing is
   * added. When another has that name, `ask` says whether to replace it, keep both (the new one is
   * saved under the lowest free number after the name) or cancel. Rejects when storage refuses, with
   * the list as it was.
   */
  save(material: SavedMaterial, ask: (name: string) => Promise<NameClash>): Promise<SaveResult> {
    return this.run(async () => {
      await this.reload(); // another tab may have saved since the list was read
      const named = this.list().filter((e) => e.material.name === material.name);
      const same = named.find((e) => sameLook(e.material, material));
      if (same) return { status: 'already', entry: same };

      let target: { id: string; savedAt: number } | undefined;
      let name = material.name;
      if (named.length > 0) {
        const answer = await ask(material.name);
        if (answer === 'cancel') return { status: 'cancelled' };
        if (answer === 'replace') target = named[0];
        else name = freeName(material.name, this.list().map((e) => e.material.name));
      }
      const entry = await this.write(target?.id ?? this.newId(), target?.savedAt ?? this.now(), { ...material, name });
      return { status: target ? 'replaced' : 'saved', entry };
    });
  }

  /** Removes the textures with these ids, each on its own: one that cannot be removed stays and is reported. */
  remove(ids: readonly string[]): Promise<RemoveResult> {
    return this.run(async () => {
      const result: RemoveResult = { removed: [], failed: [] };
      for (const id of ids) {
        try {
          await this.store.remove(id);
          this.held.delete(id);
          result.removed.push(id);
        } catch {
          result.failed.push(id);
        }
      }
      if (result.removed.length > 0) this.emit();
      return result;
    });
  }

  private async write(id: string, savedAt: number, material: SavedMaterial): Promise<SavedEntry> {
    const text = writeSavedTexture({ savedAt, material });
    const saved = readSavedTexture(text);
    if (!saved) throw new Error('This material cannot be kept as a texture.');
    await this.store.write(id, text); // on failure the list stays as it was
    const entry: SavedEntry = { id, ...saved };
    this.held.set(id, { entry, text });
    this.emit();
    return entry;
  }

  private async reload(): Promise<void> {
    const read = new Map<string, Held>();
    for (const { id, text } of await this.store.list()) {
      const saved = readSavedTexture(text);
      if (saved) read.set(id, { entry: { id, ...saved }, text });
    }
    const changed =
      read.size !== this.held.size || [...read].some(([id, h]) => this.held.get(id)?.text !== h.text);
    this.held = read;
    if (changed) this.emit();
  }

  private run<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job);
    this.queue = next.catch(() => {});
    return next;
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}
