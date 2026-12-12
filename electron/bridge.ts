import type { DesktopBridge } from '../src/io/platform/desktopBridge';
import type { CheckResult, DownloadResult, UpdateProgress } from '../src/io/platform/updates';
import { EVENTS, INVOKE } from './channels';

/** `ipcRenderer.invoke`, as the preload passes it. */
export type Invoke = (channel: string, ...args: unknown[]) => Promise<unknown>;
/** Listens for a message from the main process; the listener gets the message's arguments only. */
export type Listen = (channel: string, listener: (...args: unknown[]) => void) => void;

/**
 * The bridge the preload exposes to the page: exactly the operations `DesktopHost` needs, each one
 * fixed IPC channel. The page never gets `ipcRenderer` or a way to name a channel. `platform` is the
 * preload's `process.platform`.
 */
export function createBridge(invoke: Invoke, listen: Listen, platform: string): DesktopBridge {
  const call =
    <T>(channel: string) =>
    (...args: unknown[]) =>
      invoke(channel, ...args) as Promise<T>;

  const bridge: DesktopBridge = {
    appDataDir: call<string>(INVOKE.appDataDir),
    sep: platform === 'win32' ? '\\' : '/',

    pickOpen: call<string | null>(INVOKE.pickOpen),
    pickSave: call<string | null>(INVOKE.pickSave),
    ask: call<boolean>(INVOKE.ask),

    readFile: call<Uint8Array>(INVOKE.readFile),
    writeFile: call<void>(INVOKE.writeFile),
    exists: call<boolean>(INVOKE.exists),
    rename: call<void>(INVOKE.rename),
    remove: call<void>(INVOKE.remove),
    mkdir: call<void>(INVOKE.mkdir),
    readDir: call<string[]>(INVOKE.readDir),

    setMenu: call<void>(INVOKE.setMenu),
    onMenuClick: (handler) => listen(EVENTS.menuClick, (id) => handler(String(id))),

    setTheme: call<void>(INVOKE.setTheme),

    onCloseRequested: (mayClose) => {
      listen(EVENTS.closeRequested, () => {
        // A failing or throwing `mayClose` keeps the window open: unsaved work is not thrown away.
        void Promise.resolve()
          .then(mayClose)
          .then(
            (close) => invoke(INVOKE.closeAnswer, close === true),
            () => invoke(INVOKE.closeAnswer, false),
          );
      });
      void invoke(INVOKE.holdClose);
    },

    takeOpenedFiles: call<string[]>(INVOKE.takeOpenedFiles),
    onFileOpened: (handler) => listen(EVENTS.fileOpened, () => handler()),

    // None of these takes a value from the page: the shell knows the one address it checks.
    updatesSupported: () => call<boolean>(INVOKE.updatesSupported)(),
    updatesCheck: () => call<CheckResult>(INVOKE.updatesCheck)(),
    updatesDownload: () => call<DownloadResult>(INVOKE.updatesDownload)(),
    updatesCancel: () => call<void>(INVOKE.updatesCancel)(),
    updatesInstallOnQuit: () => call<void>(INVOKE.updatesInstallOnQuit)(),
    updatesQuitAndInstall: () => call<void>(INVOKE.updatesQuitAndInstall)(),
    onUpdateProgress: (handler) => listen(EVENTS.updatesProgress, (progress) => handler(progress as UpdateProgress)),
  };
  return Object.freeze(bridge);
}
