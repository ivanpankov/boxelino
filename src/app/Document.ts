import type { History } from '../commands/History';
import { FormatError } from '../io/format';
import {
  type AutosaveFile,
  type FileFilter,
  type FileRef,
  isDownload,
  type Platform,
  toText,
} from '../io/platform/Platform';
import { fingerprint } from './fingerprint';

export const EXTENSION = '.boxe';
export const FILTERS: FileFilter[] = [{ description: 'Boxelino files', extensions: [EXTENSION] }];
const UNTITLED = 'Untitled';

/** What the person answers when asked to save changes. */
export type SaveChoice = 'save' | 'discard';

/** What the document needs from the app around it. */
export interface DocumentHooks {
  /** The current model and view as file text. */
  serialize(): string;
  /** Replaces the model and view with a file's. Throws a `FormatError` for a bad file, before changing anything. */
  load(text: string): void;
  /** Replaces the model with an empty one. */
  reset(): void;
  /** Asks whether to save changes to `name`. Null means cancel. */
  askSave(name: string): Promise<SaveChoice | null>;
  /** Tells the person why a file could not be opened. */
  showError(message: string): void;
  /**
   * Saving handed the file to the browser as a download (it cannot save in place), so it is in the
   * downloads folder or wherever the browser put it, and the next save makes another copy.
   */
  downloaded?(name: string): void;
  /** The name or the saved state changed. `dirty` is whether there are unsaved changes now. */
  changed(dirty: boolean): void;
  /**
   * The person chose not to save before the window closes: anything kept of the unsaved work (the
   * autosave copy) can go, or the next start would offer to restore what they threw away. The
   * window closes once it resolves.
   */
  discardedOnClose?(): Promise<void>;
}

/**
 * The file the person is working on: its name and where it lives, and whether it has
 * unsaved changes. "Unsaved" means the history is not where it was when the file was last
 * saved, so undoing back to the saved point makes it clean again.
 */
export class Document {
  private ref: FileRef | null = null;
  private fileName = UNTITLED;
  private savedPosition: object | null = null;
  /** A fingerprint of the file's contents as last read or written here. */
  private hash: Promise<string | null> = Promise.resolve(null);
  /** Recovered work that is checking whether it may use its old file again. */
  private reconnecting: { file: AutosaveFile; done: Promise<void> } | null = null;
  /** Counts replacements of the file, so a check that finishes late changes nothing. */
  private generation = 0;

  constructor(
    private readonly platform: Platform,
    private readonly history: History,
    private readonly hooks: DocumentHooks,
  ) {}

  get name(): string {
    return this.fileName;
  }

  get dirty(): boolean {
    return this.history.position !== this.savedPosition;
  }

  /**
   * The file for the autosave copy to remember, or undefined when there is none. What it returns
   * belongs to the document at the time of the call, and it never waits for the person.
   */
  file(): Promise<AutosaveFile | undefined> {
    if (this.reconnecting) return Promise.resolve(this.reconnecting.file);
    const ref = this.ref;
    return this.hash.then((hash) => (ref && hash ? { ref, hash } : undefined));
  }

  /** The window title: a dot before the name while there are unsaved changes. */
  get title(): string {
    return `${this.dirty ? '• ' : ''}${this.fileName} — Boxelino`;
  }

  /** Call after the history changed, so the title follows. */
  refresh(): void {
    this.platform.setTitle(this.title);
  }

  /**
   * Warns before the window closes with unsaved changes; where the host can hold the close, the
   * usual save / discard / cancel decides. Files the operating system hands over open through the
   * same path as a recent file, which asks about unsaved changes first.
   */
  watchClose(): void {
    this.platform.confirmClose(
      () => this.dirty,
      () => this.mayClose(),
    );
    this.platform.onExternalOpen?.((ref) => void this.openRecent(ref));
    this.refresh();
  }

  /**
   * The close question: with unsaved work, save, discard or cancel. True when the app may quit (the
   * window closing, and an update restarting it, ask the same).
   */
  mayClose(): Promise<boolean> {
    return this.settle(() => this.hooks.discardedOnClose?.());
  }

  // ------------------------------------------------------------------ actions

  /** Starts an empty document. Returns false when the person cancelled. */
  async newDocument(): Promise<boolean> {
    if (!(await this.settle())) return false;
    this.hooks.reset();
    this.start(null, UNTITLED);
    return true;
  }

  /** Asks for a file and opens it. Returns false when cancelled or the file was bad. */
  async open(): Promise<boolean> {
    if (!(await this.settle())) return false;
    const opened = await this.platform.openFile(FILTERS);
    return opened ? this.load(opened.ref, opened.bytes) : false;
  }

  async openRecent(ref: FileRef): Promise<boolean> {
    if (!(await this.settle())) return false;
    const opened = await this.platform.openRecent(ref);
    if (!opened) {
      this.hooks.showError(`${ref.name} could not be opened. It may have been moved or deleted.`);
      return false;
    }
    return this.load(opened.ref, opened.bytes);
  }

  /** Saves to the current file, or asks where for a new document. Returns false when cancelled. */
  async save(): Promise<boolean> {
    await this.reconnecting?.done;
    return this.write(this.ref);
  }

  async saveAs(): Promise<boolean> {
    return this.write(null, true);
  }

  /**
   * Opens recovered work, which counts as having unsaved changes because it is not on disk. With
   * the `file` it came from, connects to that file again if its contents are as this work last saw
   * them, so Save writes to it; otherwise the document has no file and Save asks where. Throws a
   * `FormatError` for bad text, changing nothing.
   */
  recover(text: string, name: string, file?: AutosaveFile): void {
    this.hooks.load(text);
    this.replaced(null, Promise.resolve(null));
    if (file) this.reconnecting = { file, done: this.reconnect(file, this.generation) };
    this.fileName = name;
    this.history.clear();
    this.savedPosition = {}; // a position the history never has: dirty until saved
    this.hooks.changed(true);
    this.refresh();
  }

  // ------------------------------------------------------------------ helpers

  /**
   * Before replacing the document or closing the window: offers to save unsaved changes. False when
   * the person cancels. `onDiscard` runs, and is awaited, when they choose not to save.
   */
  private async settle(onDiscard?: () => Promise<void> | void): Promise<boolean> {
    if (!this.dirty) return true;
    const choice = await this.hooks.askSave(this.fileName);
    if (choice === null) return false;
    if (choice === 'save') return this.save();
    await onDiscard?.();
    return true;
  }

  /**
   * Writes the document. False when the person cancelled or the write failed; a failure is told to
   * the person, and the document keeps its unsaved changes and its file.
   */
  private async write(ref: FileRef | null, forceAsk = false): Promise<boolean> {
    const data = this.hooks.serialize();
    const suggested = `${this.fileName}${EXTENSION}`;
    let saved: FileRef | null;
    try {
      saved = forceAsk
        ? await this.platform.saveFileAs(data, suggested, FILTERS)
        : await this.platform.saveFile(ref, data, suggested, FILTERS);
    } catch (error) {
      const reason = error instanceof Error && error.message ? ` ${error.message}` : '';
      this.hooks.showError(`${this.fileName} could not be saved.${reason}`);
      return false;
    }
    if (!saved) return false;
    this.replaced(saved, fingerprint(data));
    this.fileName = stripExtension(saved.name);
    this.savedPosition = this.history.position;
    this.hooks.changed(false);
    if (isDownload(saved)) this.hooks.downloaded?.(saved.name);
    this.refresh();
    return true;
  }

  /** Reads the file (the browser may ask permission) and takes it only if no one has changed it. */
  private async reconnect(file: AutosaveFile, generation: number): Promise<void> {
    let found: FileRef | null = null;
    try {
      const opened = await this.platform.openRecent(file.ref);
      if (opened && (await fingerprint(opened.bytes)) === file.hash) found = opened.ref;
    } catch {
      /* it cannot be checked: Save asks where */
    }
    if (generation !== this.generation) return;
    this.reconnecting = null;
    if (!found) return;
    this.ref = found;
    this.hash = Promise.resolve(file.hash);
    this.fileName = stripExtension(found.name);
    this.refresh();
  }

  /** The document now belongs to another file, or none. */
  private replaced(ref: FileRef | null, hash: Promise<string | null>): void {
    this.generation++;
    this.reconnecting = null;
    this.ref = ref;
    this.hash = hash;
  }

  private load(ref: FileRef, bytes: Uint8Array): boolean {
    try {
      this.hooks.load(toText(bytes));
    } catch (error) {
      this.hooks.showError(
        error instanceof FormatError
          ? `${ref.name} could not be opened. ${error.message}`
          : `${ref.name} could not be opened.`,
      );
      return false;
    }
    this.start(ref, stripExtension(ref.name), fingerprint(bytes));
    return true;
  }

  /** A fresh history for a new or opened document, with nothing unsaved. */
  private start(ref: FileRef | null, name: string, hash: Promise<string | null> = Promise.resolve(null)): void {
    this.replaced(ref, hash);
    this.fileName = name;
    this.history.clear();
    this.savedPosition = this.history.position;
    this.hooks.changed(false);
    this.refresh();
  }
}

function stripExtension(name: string): string {
  return name.toLowerCase().endsWith(EXTENSION) ? name.slice(0, -EXTENSION.length) : name;
}
