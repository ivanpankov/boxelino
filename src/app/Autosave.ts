import type { AutosaveEntry, AutosaveFile, Platform } from '../io/platform/Platform';

/** What the autosave needs to know about the document. */
export interface AutosaveHooks {
  serialize(): string;
  name(): string;
  dirty(): boolean;
  /** The document's file, for the copy to remember. */
  file?(): Promise<AutosaveFile | undefined>;
}

/** Schedules work later. The default is `setTimeout`; tests pass a fake. */
export interface Scheduler {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const REAL: Scheduler = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** How long after the last change the document is written. */
export const AUTOSAVE_DELAY_MS = 3000;

export type RecoverAnswer = 'restore' | 'discard' | null;

/**
 * Keeps a copy of unsaved work in the platform's autosave storage, so a crash or a closed
 * tab does not lose it. A change schedules a write a few seconds later, and each further
 * change pushes it back (a debounce), so the work is done off the frame that handled the
 * edit and not while someone is still dragging. A save, a new document, or going back to
 * the saved state removes the copy.
 */
export class Autosave {
  private timer: unknown = null;
  private written = false;
  /** Bumped by `clear`, so a write that finishes after it removes what it wrote. */
  private generation = 0;

  /** This session's copy. Copies from other sessions (kept at start-up) are never overwritten. */
  private id: string;

  constructor(
    private readonly platform: Platform,
    private readonly hooks: AutosaveHooks,
    private readonly scheduler: Scheduler = REAL,
    private delayMs = AUTOSAVE_DELAY_MS,
    sessionId: string = newSessionId(),
  ) {
    this.id = sessionId;
  }

  /** How long after a change the copy is written (the autosave interval). */
  setDelay(ms: number): void {
    this.delayMs = Math.max(1000, ms);
  }

  /** Call after the document changed. */
  touch(): void {
    this.cancel();
    if (!this.hooks.dirty()) {
      // Back at the saved state: an older copy would only offer to restore something stale.
      if (this.written) void this.clear();
      return;
    }
    this.timer = this.scheduler.set(() => void this.flush(), this.delayMs);
  }

  /** Writes now. */
  async flush(): Promise<void> {
    this.cancel();
    if (!this.hooks.dirty()) return;
    const generation = this.generation;
    const entry: AutosaveEntry = {
      id: this.id,
      text: this.hooks.serialize(),
      name: this.hooks.name(),
      savedAt: Date.now(),
    };
    // Asked for now, with the text, so both belong to the same document.
    const file = await this.hooks.file?.();
    if (generation !== this.generation) return; // saved or replaced meanwhile: nothing to keep
    if (file) entry.file = file;
    await this.platform.autosave.write(entry);
    this.written = true;
    if (generation !== this.generation) await this.clear();
  }

  /** Removes this session's copy and any write that is waiting. */
  async clear(): Promise<void> {
    this.cancel();
    this.generation++;
    this.written = false;
    await this.platform.autosave.clear(this.id);
  }

  /**
   * At start-up: offers each stored copy, newest first. Restore opens it (and it becomes this
   * session's copy, removed when the work is saved); Discard removes it and offers the next;
   * cancelling the question keeps it and every copy not yet offered for the next start. Kept
   * copies are never overwritten, because this session writes under its own id.
   */
  async recover(
    ask: (entry: AutosaveEntry) => Promise<RecoverAnswer>,
    restore: (entry: AutosaveEntry) => void,
  ): Promise<'none' | 'restored' | 'discarded' | 'kept'> {
    const entries = (await this.platform.autosave.list()).filter((e) => e.id !== this.id);
    let outcome: 'none' | 'discarded' = 'none';
    for (const entry of entries) {
      const answer = await ask(entry);
      if (answer === 'restore') {
        restore(entry);
        this.id = entry.id; // the stored copy is now this session's unsaved work
        this.written = true;
        return 'restored';
      }
      if (answer !== 'discard') return 'kept';
      await this.platform.autosave.clear(entry.id);
      outcome = 'discarded';
    }
    return outcome;
  }

  private cancel(): void {
    if (this.timer !== null) this.scheduler.clear(this.timer);
    this.timer = null;
  }
}

function newSessionId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `session-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
