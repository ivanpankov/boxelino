import { sameLook } from '../core/ops/textureMaterial';
import type { SavedTextureStore } from '../io/platform/Platform';
import { type SavedMaterial, type SavedTexture, readSavedTexture, writeSavedTexture } from '../io/savedTextureFormat';
import { freeName } from '../textures/imageFile';

/** One texture of the list: its id in storage, when it was first saved, and the material. */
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

/**
 * What `addMany` did, for the materials given: those added (with the names they got), those that
 * looked like a texture already in the list, and those that could not be stored.
 */
export interface AddManyResult {
  added: SavedEntry[];
  already: SavedMaterial[];
  failed: SavedMaterial[];
}

/** The id of the entry that says the starter set was written: no reader takes its text for a texture. */
export const STARTER_MARKER_ID = 'starter-set';
const STARTER_MARKER_TEXT = JSON.stringify({ format: 'boxelino-starter-set', version: 1 });

/** The id a starter texture is stored under: fixed, so that two tabs starting together write the same entries. */
export function starterId(name: string): string {
  return `starter-${
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'texture'
  }`;
}

/** Gives the starter textures: the file in the app (`app/starterSet.ts`). */
export type StarterSource = () => Promise<readonly SavedMaterial[]>;

interface Held {
  entry: SavedEntry;
  /** The text in storage, to tell whether a re-read found a change. */
  text: string;
}

/**
 * The Textures list: every texture a person can choose, over the platform's store. The list is held
 * in memory and follows storage: it changes only after a write or removal succeeded, and `load` reads
 * it again (so a texture saved in another tab shows). Entries that cannot be read are left out and
 * left in storage, for a version that can. Operations run one after another, so two quick saves
 * cannot both pass the check that a texture is already there.
 *
 * With a `starter` source, the first `load` on a store that has no marker entry writes the starter
 * textures under fixed ids and then the marker; a texture removed later stays removed, as the marker
 * stays. When storage refuses, the starter textures are held in memory until it is closed.
 */
export class SavedTextures {
  private held = new Map<string, Held>();
  /** The starter textures kept in memory because storage refused them: shown, never written. */
  private memory = new Map<string, Held>();
  /** Whether the last read of storage found the marker entry. */
  private marked = false;
  private readonly listeners = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly starter: StarterSource | undefined;

  constructor(
    private readonly store: SavedTextureStore,
    options: { now?: () => number; newId?: () => string; starter?: StarterSource } = {},
  ) {
    this.now = options.now ?? Date.now;
    this.newId = options.newId ?? (() => crypto.randomUUID());
    this.starter = options.starter;
  }

  /** The textures, in the order they were first saved: a replaced one keeps its place. */
  list(): SavedEntry[] {
    const kept = [...this.memory.values()].filter((h) => !this.held.has(h.entry.id));
    return [...this.held.values(), ...kept]
      .map((h) => h.entry)
      .sort((a, b) => a.savedAt - b.savedAt || a.id.localeCompare(b.id));
  }

  /** Calls `listener` whenever the list changes. Returns the function that stops it. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /**
   * Reads storage again, and writes the starter textures first when it has never held them. Resolves
   * with the list as it is, even when storage cannot be read: the starter textures are then held in
   * memory.
   */
  load(): Promise<void> {
    return this.run(async () => {
      let readable = true;
      try {
        await this.reload();
      } catch {
        readable = false;
      }
      await this.seed(readable);
    });
  }

  /**
   * Keeps a copy of `material`. When the same texture (look and group) is already saved under its name,
   * nothing is added. When another has that name, `ask` says whether to replace it, keep both (the new one is
   * saved under the lowest free number after the name) or cancel. Rejects when storage refuses, with
   * the list as it was.
   */
  save(material: SavedMaterial, ask: (name: string) => Promise<NameClash>): Promise<SaveResult> {
    return this.run(async () => {
      await this.reload(); // another tab may have saved since the list was read
      const named = this.list().filter((e) => e.material.name === material.name);
      const same = named.find((e) => sameLook(e.material, material) && e.material.group === material.group);
      if (same) return { status: 'already', entry: same };

      let target: { id: string; savedAt: number } | undefined;
      let name = material.name;
      if (named.length > 0) {
        const answer = await ask(material.name);
        if (answer === 'cancel') return { status: 'cancelled' };
        if (answer === 'replace') target = named[0];
        else
          name = freeName(
            material.name,
            this.list().map((e) => e.material.name),
          );
      }
      const entry = await this.write(target?.id ?? this.newId(), target?.savedAt ?? this.stamp(), {
        ...material,
        name,
      });
      return { status: target ? 'replaced' : 'saved', entry };
    });
  }

  /**
   * Adds every material that does not look like a texture already in the list (nor like one added a
   * moment before, from this call), without questions: a name that is taken gets the lowest free number
   * after it. Each is written on its own, so one that cannot be stored does not keep the others out; the
   * result says which were added, which were already there and which failed.
   */
  addMany(materials: readonly SavedMaterial[]): Promise<AddManyResult> {
    return this.run(async () => {
      try {
        await this.reload();
      } catch {
        // storage cannot be read: the writes below will say so, one by one
      }
      const result: AddManyResult = { added: [], already: [], failed: [] };
      const names = new Set(this.list().map((e) => e.material.name));
      for (const material of materials) {
        if (this.list().some((e) => sameLook(e.material, material))) {
          result.already.push(material);
          continue;
        }
        const name = freeName(material.name, names);
        try {
          const entry = await this.write(this.newId(), this.stamp(), { ...material, name });
          names.add(name);
          result.added.push(entry);
        } catch {
          result.failed.push(material);
        }
      }
      return result;
    });
  }

  /** Removes the textures with these ids, each on its own: one that cannot be removed stays and is reported. */
  remove(ids: readonly string[]): Promise<RemoveResult> {
    return this.run(async () => {
      const result: RemoveResult = { removed: [], failed: [] };
      for (const id of ids) {
        if (this.memory.delete(id)) {
          result.removed.push(id);
          continue;
        }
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

  /** A time for a texture first saved now: after every texture in the list, so that a batch keeps its order. */
  private stamp(): number {
    const newest = Math.max(-Infinity, ...this.list().map((e) => e.savedAt));
    return Math.max(this.now(), newest + 1);
  }

  private async reload(): Promise<void> {
    const read = new Map<string, Held>();
    let marked = false;
    for (const { id, text } of await this.store.list()) {
      if (id === STARTER_MARKER_ID) marked = true;
      const saved = readSavedTexture(text);
      if (saved) read.set(id, { entry: { id, ...saved }, text });
    }
    const changed = read.size !== this.held.size || [...read].some(([id, h]) => this.held.get(id)?.text !== h.text);
    this.held = read;
    this.marked = marked;
    if (changed) this.emit();
  }

  /**
   * Writes the starter textures, then the marker, when the store has no marker. `readable` is false
   * when storage could not even be read: nothing is written then (the marker may be there, and a
   * texture the person removed must not come back), and the starter textures are held in memory.
   */
  private async seed(readable: boolean): Promise<void> {
    if (!this.starter || (readable && this.marked)) return;
    let materials: readonly SavedMaterial[];
    try {
      materials = await this.starter();
    } catch {
      return; // the file in the app could not be read: the list is whatever storage holds
    }
    const entries = materials.map((material, i): Held => {
      const saved: SavedTexture = { savedAt: i + 1, material };
      const text = writeSavedTexture(saved);
      return { entry: { id: starterId(material.name), ...saved }, text };
    });
    if (readable) {
      try {
        // Fixed ids and fixed texts: another tab starting at the same moment writes the same entries.
        for (const { entry, text } of entries) if (!this.held.has(entry.id)) await this.store.write(entry.id, text);
        await this.store.write(STARTER_MARKER_ID, STARTER_MARKER_TEXT);
        this.memory.clear();
        await this.reload().catch(() => {}); // what was written shows at the next read
        return;
      } catch {
        // fall through: held in memory for the session
      }
    }
    // Held for the session: storage refused, or cannot be read. Textures the person has already are kept.
    this.memory = new Map(entries.filter((h) => !this.held.has(h.entry.id)).map((h) => [h.entry.id, h]));
    this.emit();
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
