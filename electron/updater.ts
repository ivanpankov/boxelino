// The real `Updater` (electron/updates.ts) over `electron-updater`. Wiring only: what the app decides
// lives in `updates.ts`, which the tests run with a scripted updater. This file is loaded only when
// the install can update itself, so a build run from source never touches the library.
import { CancellationToken, NsisUpdater, type ProgressInfo } from 'electron-updater';
import { type Updater, downloadFailure, throttled } from './updates';

/** Progress reaches the page at most this often (ms): a fast download would otherwise flood the bridge. */
export const PROGRESS_INTERVAL_MS = 250;

/**
 * Looks for updates only where the build wrote `app-update.yml` (the project's GitHub releases). It
 * never downloads by itself, never goes back to an older version, ignores pre-releases, and installs
 * a downloaded update when the app quits.
 */
export function createUpdater(): Updater {
  const library = new NsisUpdater();
  library.autoDownload = false;
  library.autoInstallOnAppQuit = true;
  library.allowDowngrade = false;
  library.allowPrerelease = false;
  library.disableWebInstaller = true;
  library.logger = null;

  let token: CancellationToken | null = null;
  return {
    async check() {
      const result = await library.checkForUpdates();
      // Null: the library is not active (it found no update configuration), which is not "newest".
      if (result === null) throw new Error('Updates are not active');
      return result.isUpdateAvailable ? result.updateInfo.version : null;
    },

    async download(onProgress) {
      const mine = new CancellationToken();
      token = mine;
      const forward = throttled(
        (info: ProgressInfo) => onProgress({ percent: info.percent, transferred: info.transferred, total: info.total }),
        PROGRESS_INTERVAL_MS,
      );
      library.on('download-progress', forward);
      try {
        await library.downloadUpdate(mine);
      } catch (error) {
        throw downloadFailure(error, mine.cancelled);
      } finally {
        library.off('download-progress', forward);
        token = null;
      }
    },

    cancel: () => token?.cancel(),
    installOnQuit: () => void (library.autoInstallOnAppQuit = true),
    // Silent, and started again afterwards. The page has already asked its close question.
    quitAndInstall: () => library.quitAndInstall(true, true),
  };
}
