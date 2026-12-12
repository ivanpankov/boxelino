import type { ThemeSource } from '../../app/Theme';
import type { NativeSubmenu } from '../../ui/nativeMenu';
import type { FileFilter } from './Platform';
import type { UpdateService } from './updates';

/**
 * Exactly what `DesktopPlatform` needs from the desktop shell. `electronHost.ts` implements it over
 * Electron's preload bridge; the tests give `DesktopPlatform` a fake one, so the desktop platform
 * runs in Node with no DOM. Paths are absolute.
 */
export interface DesktopHost {
  /** The app's own data folder (`$APPDATA`), where the recent list and autosaves live. */
  appDataDir(): Promise<string>;
  /** Joins path parts with the system's separator. */
  join(...parts: string[]): Promise<string>;

  /** The native Open dialog for one file. Null when the person cancels. */
  pickOpen(filters: FileFilter[]): Promise<string | null>;
  /** The native Save dialog. Null when the person cancels. */
  pickSave(suggestedName: string, filters: FileFilter[]): Promise<string | null>;
  /** A native yes / no question. */
  ask(message: string): Promise<boolean>;

  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  exists(path: string): Promise<boolean>;
  /** Replaces `to` if it exists. */
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** Creates the folder and any missing parents; does nothing if it exists. */
  mkdir(path: string): Promise<void>;
  /** The names of the files in a folder. */
  readDir(path: string): Promise<string[]>;

  setTitle(title: string): void;
  /** True on macOS, where the menu bar gets an app menu. */
  readonly macos: boolean;
  /** Replaces the window's native menu bar; a click on an item calls `onClick` with its id. */
  setMenu(submenus: NativeSubmenu[], onClick: (id: string) => void): Promise<void>;
  /** Makes the window (native menus, title bar, background) follow the person's theme choice. */
  setTheme(source: ThemeSource): Promise<void>;
  /**
   * Holds every request to close the window until `mayClose` resolves: true closes the window,
   * false keeps it open.
   */
  onCloseRequested(mayClose: () => Promise<boolean>): void;
  /** Files the operating system handed over since the last call (the bridge's `takeOpenedFiles`). */
  takeOpenedFiles(): Promise<string[]>;
  /** Calls `handler` whenever the shell has received more files (the bridge's `onFileOpened`). */
  onFileOpened(handler: () => void): void;
  /** Updating the app (the bridge's update operations); a host that cannot has none. */
  readonly updates?: UpdateService;
}
