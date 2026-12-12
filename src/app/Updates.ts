import type { UpdateProgress, UpdateService } from '../io/platform/updates';
import type { UpdateSettings } from './UpdateSettings';

/** A download in progress, as the person sees it. */
export interface ProgressView {
  update(progress: UpdateProgress): void;
  /** Shows it again, after the person hid it. */
  show(): void;
  close(): void;
}

/** The questions and messages of updating, drawn by `ui/UpdateDialog.ts` and scripted in the tests. */
export interface UpdateView {
  /** Tells the person something; resolves when they have read it. */
  tell(message: string): Promise<void>;
  /** A newer version exists: true to download it, false for Not now (also Esc). */
  offer(version: string, installed: string): Promise<boolean>;
  /** Shows the download's progress without blocking the app; `cancel` is called when the person cancels it. */
  showProgress(version: string, cancel: () => void): ProgressView;
  /** The download is complete: true to restart now, false for later (also Esc). */
  askRestart(version: string): Promise<boolean>;
  /** A download failed: true to try again. */
  askRetry(message: string): Promise<boolean>;
}

export interface UpdatesDeps {
  service: UpdateService;
  view: UpdateView;
  settings: UpdateSettings;
  /** The version installed. */
  installed: string;
  /** The page's own close question: save, discard or cancel when there is unsaved work. True when the app may quit. */
  mayClose: () => Promise<boolean>;
}

export const MESSAGES = {
  newest: (installed: string) => `Boxelino ${installed} is the newest version.`,
  checkFailed: 'The check for updates could not be made. Check your internet connection and try again.',
  downloadFailed: 'The update could not be downloaded. Your installed version is unchanged.',
  checksum:
    'The update could not be installed: the downloaded file did not match its checksum, so it was deleted. Your installed version is unchanged.',
  restartFailed: 'Boxelino could not restart to install the update. It will be installed when you next quit.',
  downloading: 'An update is already being downloaded.',
} as const;

/**
 * Updating, as the person meets it: Help → Check for Updates…, an optional check at start-up, and the
 * steps after a find (offer, download with progress, restart now or later). It holds no DOM and
 * names no address: the shell knows where to look, and this asks it through `UpdateService`.
 */
export class Updates {
  private supportedAnswer: Promise<boolean> | null = null;
  private busy = false;
  private downloading: ProgressView | null = null;
  private startedUp = false;

  constructor(private readonly deps: UpdatesDeps) {
    deps.service.onProgress((progress) => this.downloading?.update(progress));
  }

  /** Whether this install can update itself: asked once, and a failed question counts as no. */
  supported(): Promise<boolean> {
    this.supportedAnswer ??= this.deps.service.supported().catch(() => false);
    return this.supportedAnswer;
  }

  /** Help → Check for Updates…: every outcome is shown. */
  async checkNow(): Promise<void> {
    if (this.downloading) return this.downloading.show();
    await this.run(true);
  }

  /**
   * The check when Boxelino starts, once per start and only when the person turned it on. It shows a
   * dialog only for a newer version: no network and no news say nothing.
   */
  async checkAtStart(): Promise<void> {
    if (this.startedUp || !this.deps.settings.values.checkAtStart) return;
    this.startedUp = true;
    if (await this.supported()) await this.run(false);
  }

  private async run(interactive: boolean): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.flow(interactive);
    } catch {
      if (interactive) await this.deps.view.tell(MESSAGES.checkFailed);
    } finally {
      this.busy = false;
    }
  }

  private async flow(interactive: boolean): Promise<void> {
    const { service, view, installed } = this.deps;
    const found = await service.check();
    switch (found.result) {
      case 'newest':
        if (interactive) await view.tell(MESSAGES.newest(installed));
        return;
      case 'failed':
        if (interactive) await view.tell(MESSAGES.checkFailed);
        return;
      case 'state':
        // The shell is already busy: a download from before a reload, or one that has finished.
        if (found.state === 'downloaded' && found.version) await this.restart(found.version);
        else if (found.state === 'downloading' && interactive) await view.tell(MESSAGES.downloading);
        return;
      case 'available':
        if (!(await view.offer(found.version, installed))) return;
        if (await this.download(found.version)) await this.restart(found.version);
    }
  }

  /** Downloads, showing progress, until it is done or the person gives up. True when it is done. */
  private async download(version: string): Promise<boolean> {
    const { service, view } = this.deps;
    for (;;) {
      this.downloading = view.showProgress(version, () => void service.cancel().catch(() => {}));
      let result;
      try {
        result = await service.download();
      } catch {
        result = { result: 'failed' as const };
      } finally {
        this.downloading.close();
        this.downloading = null;
      }
      switch (result.result) {
        case 'done':
          return true;
        case 'failed':
        case 'checksum':
          if (!(await view.askRetry(result.result === 'checksum' ? MESSAGES.checksum : MESSAGES.downloadFailed))) {
            return false;
          }
          continue;
        default: // cancelled, or the shell was not in a state to download
          return false;
      }
    }
  }

  /**
   * Restart now installs after the same save-or-discard question as closing the window; later, and a
   * cancel at that question, leave the app running and install the update when it next quits.
   */
  private async restart(version: string): Promise<void> {
    const { service, view, mayClose } = this.deps;
    if (!(await view.askRestart(version)) || !(await mayClose())) {
      await service.installOnQuit().catch(() => {});
      return;
    }
    try {
      await service.quitAndInstall();
    } catch {
      await view.tell(MESSAGES.restartFailed);
    }
  }
}
