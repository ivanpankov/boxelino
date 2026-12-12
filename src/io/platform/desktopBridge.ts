import type { ThemeSource } from '../../app/Theme';
import type { NativeSubmenu } from '../../ui/nativeMenu';
import type { FileFilter } from './Platform';
import type { CheckResult, DownloadResult, UpdateProgress } from './updates';

/**
 * The name under which Electron's preload puts the bridge on the page's global object. `select.ts`
 * only checks that it is there; `electronHost.ts` is the one file that calls it
 * (tests/platform.test.ts).
 */
export const BRIDGE_GLOBAL = 'boxelinoDesktop';

/**
 * Everything the page can ask of the desktop shell: exactly what `DesktopHost` needs, and nothing
 * more. The preload builds it (`electron/bridge.ts`) and the main process does the work, checking
 * every path against its allowlist. Paths are absolute.
 */
export interface DesktopBridge {
  /** The app's own data folder. */
  appDataDir(): Promise<string>;
  /** The system's path separator (a sandboxed preload has no `path` module, so the page joins). */
  readonly sep: string;

  /** The native Open dialog for one file; the picked path is allowed from then on. Null when cancelled. */
  pickOpen(filters: FileFilter[]): Promise<string | null>;
  /** The native Save dialog; the picked path is allowed from then on. Null when cancelled. */
  pickSave(suggestedName: string, filters: FileFilter[]): Promise<string | null>;
  /** A native yes / no question. */
  ask(message: string): Promise<boolean>;

  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  exists(path: string): Promise<boolean>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  readDir(path: string): Promise<string[]>;

  /** Replaces the native menu bar. */
  setMenu(submenus: NativeSubmenu[]): Promise<void>;
  /** Calls `handler` with the id of each native menu item clicked. */
  onMenuClick(handler: (id: string) => void): void;

  /** Makes the native menus, title bar and window background follow the person's theme choice. */
  setTheme(source: ThemeSource): Promise<void>;

  /**
   * Holds every request to close the window until `mayClose` resolves: true closes it, false keeps
   * it open. Until this is called, the window closes at once.
   */
  onCloseRequested(mayClose: () => Promise<boolean>): void;

  /** Files the operating system handed over since the last call. */
  takeOpenedFiles(): Promise<string[]>;
  /** Calls `handler` whenever the shell has received more files. */
  onFileOpened(handler: () => void): void;

  /** Whether this install can replace itself (the packaged Windows app). The calls below are refused when not. */
  updatesSupported(): Promise<boolean>;
  /** Looks for a newer version at the one address the shell knows. */
  updatesCheck(): Promise<CheckResult>;
  /** Downloads the version the last check found; resolves when the download has ended. */
  updatesDownload(): Promise<DownloadResult>;
  updatesCancel(): Promise<void>;
  updatesInstallOnQuit(): Promise<void>;
  /** Quits, installs the downloaded version and starts it. The caller has asked its close question. */
  updatesQuitAndInstall(): Promise<void>;
  /** Calls `handler` with the progress of a download. */
  onUpdateProgress(handler: (progress: UpdateProgress) => void): void;
}
