/**
 * Everything the app needs from its host that is not the page itself: files, autosave,
 * preferences, the window title and the unsaved-changes guard. No other code touches the File System
 * Access API, IndexedDB, `localStorage` or download links, so a native shell (`DesktopPlatform`, v2)
 * can replace the web one without changing a caller.
 */

import type { ThemeSource } from '../../app/Theme';
import type { MenuDef } from '../../ui/MenuBar';
import type { UpdateService } from './updates';

/** Which files a picker offers, for example `{ description: 'Boxelino files', extensions: ['.boxe'] }`. */
export interface FileFilter {
  description: string;
  extensions: string[];
}

/**
 * A file the user has chosen, as the app remembers it. `id` is the platform's own key
 * for it; callers only pass it back. `name` is for display.
 */
export interface FileRef {
  id: string;
  name: string;
}

/** The `id` of a file that was handed to the browser as a download: it was not written to a place we know. */
export const DOWNLOAD_ID = 'download';

export function isDownload(ref: FileRef): boolean {
  return ref.id === DOWNLOAD_ID;
}

export interface OpenedFile {
  ref: FileRef;
  bytes: Uint8Array;
}

/** The file a document is connected to, as it was when last read or written. */
export interface AutosaveFile {
  ref: FileRef;
  /** A fingerprint of the file's contents then: different contents mean someone else has written it. */
  hash: string;
}

export interface AutosaveEntry {
  /** Which session wrote it: each running app keeps its own copy, so one never overwrites another. */
  id: string;
  text: string;
  /** The name of the document that was open. */
  name: string;
  /** `Date.now()` when it was written. */
  savedAt: number;
  /** The document's file, when it had one: recovery connects to it again if it is unchanged. */
  file?: AutosaveFile;
}

/** One saved texture as the platform keeps it: an opaque text under an id. What the text holds is the app's business. */
export interface SavedTextureEntry {
  id: string;
  text: string;
}

/**
 * The textures a person has saved (the Textures list), kept between sessions. Unlike the autosave, which tries
 * again at the next change, a failed `write` or `remove` rejects, so the person can be told.
 */
export interface SavedTextureStore {
  /** Every entry that can be read, in no particular order; empty when storage is unavailable. */
  list(): Promise<SavedTextureEntry[]>;
  /** Keeps `text` under `id`, replacing an earlier text. Rejects when it cannot, leaving the earlier text as it was. */
  write(id: string, text: string): Promise<void>;
  /** Removes `id`; nothing happens when there is no such entry. Rejects when it cannot. */
  remove(id: string): Promise<void>;
}

/** What a saved texture's id may be: letters, digits, `_` and `-`, so it is safe as a file name. */
export function isSavedTextureId(id: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(id);
}

/** Small named strings that persist between sessions (the last-used unit, for example). Synchronous, because the app needs them at start-up. */
export interface Prefs {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export interface OpenOptions {
  /** Add the file to Recent files (default true). */
  remember?: boolean;
}

export interface Platform {
  /**
   * Shows a file picker. Resolves to null when the person cancels. The file is remembered for
   * Recent files unless `remember` is false (files picked for import are not documents).
   */
  openFile(filters: FileFilter[], options?: OpenOptions): Promise<OpenedFile | null>;
  /** Opens a file from the recent list again (it may ask the person for permission). Null when it cannot be opened. */
  openRecent(ref: FileRef): Promise<OpenedFile | null>;
  /**
   * Saves to `ref`, or asks where to save when `ref` is null or cannot be written to
   * directly. Resolves to where it was saved, or null when the person cancels.
   */
  saveFile(
    ref: FileRef | null,
    data: string | Uint8Array,
    suggestedName: string,
    filters: FileFilter[],
  ): Promise<FileRef | null>;
  /** Always asks where to save. */
  saveFileAs(data: string | Uint8Array, suggestedName: string, filters: FileFilter[]): Promise<FileRef | null>;
  /** Writes a file for the person to keep (an export). Nothing is remembered about it. */
  exportFile(data: string | Uint8Array, suggestedName: string, mime: string): Promise<void>;
  /** The most recently saved or opened files, newest first. */
  recentFiles(): Promise<FileRef[]>;

  /** Copies of unsaved work, one per session (by `id`). */
  autosave: {
    /** Every stored copy, newest first. */
    list(): Promise<AutosaveEntry[]>;
    /** Stores `entry`, replacing the copy with the same id. */
    write(entry: AutosaveEntry): Promise<void>;
    clear(id: string): Promise<void>;
  };
  /** The textures the person saved to Textures. */
  savedTextures: SavedTextureStore;
  prefs: Prefs;

  setTitle(title: string): void;
  /**
   * Asks the host to warn before the window closes while `isDirty()` is true. A host that can hold
   * the close (the desktop) lets `settle` decide: it offers save, discard or cancel and resolves
   * true when the window may close. Browsers allow only their own prompt, so the web ignores it.
   */
  confirmClose(isDirty: () => boolean, settle?: () => Promise<boolean>): void;
  /**
   * Hosts that the operating system hands files to (the desktop: a double-click, or the file the
   * app was started with) call `open` with each one. The caller opens it as a recent file.
   */
  onExternalOpen?(open: (ref: FileRef) => void): void;
  /**
   * Hosts with a native menu bar (the desktop) show the app's menus there, and the in-app bar is
   * hidden. Native menus cannot read their states as they open, so the caller calls the returned
   * function whenever something the menus show may have changed; the host rebuilds once per burst.
   */
  showMenus?(menus: MenuDef[]): () => void;
  /**
   * Hosts that draw around the page (the desktop: native menus, title bar and window background)
   * are told the person's theme choice, at start-up and on each change. A browser needs nothing.
   */
  setTheme?(source: ThemeSource): void;
  /**
   * Hosts that can replace the app with a newer version (the packaged Windows app) say how; they
   * answer `supported()` with false where the install cannot. Absent in a browser.
   */
  readonly updates?: UpdateService;
}

export const MAX_RECENT = 10;

/** Moves (or adds) `ref` to the front of a recent list and trims it. */
export function pushRecent(list: readonly FileRef[], ref: FileRef): FileRef[] {
  return [ref, ...list.filter((r) => r.id !== ref.id)].slice(0, MAX_RECENT);
}

export function toBytes(data: string | Uint8Array): Uint8Array {
  return typeof data === 'string' ? new TextEncoder().encode(data) : data;
}

export function toText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}
