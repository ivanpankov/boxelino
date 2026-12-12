import type { CheckResult, DownloadResult, UpdateProgress, UpdateState } from '../src/io/platform/updates';

/** Why a download did not finish. */
export type DownloadFailure = 'cancelled' | 'checksum' | 'failed';

/** A failed download, with the reason the page is told. */
export class DownloadError extends Error {
  constructor(readonly kind: DownloadFailure) {
    super(`Update download: ${kind}`);
  }
}

/** What the library throws for a download that did not match its checksum. */
const CHECKSUM_MISMATCH = 'ERR_CHECKSUM_MISMATCH';

/** Why a download rejected, in the page's terms; `cancelled` is whether the person cancelled it. */
export function downloadFailure(error: unknown, cancelled: boolean): DownloadError {
  if (cancelled) return new DownloadError('cancelled');
  const code = (error as { code?: unknown } | null)?.code;
  return new DownloadError(code === CHECKSUM_MISMATCH ? 'checksum' : 'failed');
}

/**
 * The update library, as little of it as the shell needs. `electron/updater.ts` is the real one; the
 * tests script this. Nothing here takes an address: the library reads the one the build wrote into
 * the app.
 */
export interface Updater {
  /** The newer version found, or null when this one is the newest. Rejects when it cannot tell. */
  check(): Promise<string | null>;
  /** Downloads and verifies the update; rejects with a `DownloadError`. */
  download(onProgress: (progress: UpdateProgress) => void): Promise<void>;
  /** Stops a running download. */
  cancel(): void;
  /** Installs the downloaded update when the app quits. */
  installOnQuit(): void;
  /** Quits and installs now, then starts the new version. */
  quitAndInstall(): void;
}

/**
 * The shell's update job: one at a time, in a known state, answering with plain results. A call made
 * in the wrong state does nothing and says where things stand, so a second check during a download
 * cannot start a second download.
 */
export class Updates {
  private current: UpdateState = 'idle';
  private found: string | null = null;

  constructor(
    private readonly updater: Updater,
    private readonly onProgress: (progress: UpdateProgress) => void,
  ) {}

  get state(): UpdateState {
    return this.current;
  }

  async check(): Promise<CheckResult> {
    if (this.current === 'checking' || this.current === 'downloading' || this.current === 'downloaded') {
      return this.busy();
    }
    this.current = 'checking';
    try {
      const version = await this.updater.check();
      this.found = version;
      this.current = version === null ? 'idle' : 'available';
      return version === null ? { result: 'newest' } : { result: 'available', version };
    } catch {
      // A check that cannot be made is reported as such, never as "newest".
      this.found = null;
      this.current = 'idle';
      return { result: 'failed' };
    }
  }

  async download(): Promise<DownloadResult> {
    if (this.current !== 'available') return this.busy();
    this.current = 'downloading';
    try {
      await this.updater.download((progress) => this.onProgress(progress));
      this.current = 'downloaded';
      return { result: 'done' };
    } catch (error) {
      // The version found is still on offer: a retry downloads it again.
      this.current = 'available';
      return { result: error instanceof DownloadError ? error.kind : 'failed' };
    }
  }

  cancel(): void {
    if (this.current === 'downloading') this.updater.cancel();
  }

  /** True when there was a downloaded update to install on quit. */
  installOnQuit(): boolean {
    if (this.current !== 'downloaded') return false;
    this.updater.installOnQuit();
    return true;
  }

  /** True when there was a downloaded update, and the app is on its way out. */
  quitAndInstall(): boolean {
    if (this.current !== 'downloaded') return false;
    this.updater.quitAndInstall();
    return true;
  }

  private busy(): { result: 'state'; state: UpdateState; version: string | null } {
    return { result: 'state', state: this.current, version: this.found };
  }
}

/** What decides whether this install can replace itself. */
export interface SupportFacts {
  packaged: boolean;
  platform: string;
  /** Whether `app-update.yml`, written by the installer build beside the app, exists. */
  hasUpdateConfig: boolean;
}

/** Only the packaged Windows app, built with an update address, can update itself. */
export function updatesSupported(facts: SupportFacts): boolean {
  return facts.packaged && facts.platform === 'win32' && facts.hasUpdateConfig;
}

/** At most one call to `fn` per `ms`; the latest value of a burst is kept for the next turn. */
export function throttled<T>(
  fn: (value: T) => void,
  ms: number,
  now: () => number = Date.now,
  later: (run: () => void, ms: number) => unknown = setTimeout,
): (value: T) => void {
  let last = -Infinity;
  let pending: { value: T } | null = null;
  return (value) => {
    const wait = last + ms - now();
    if (wait <= 0) {
      last = now();
      pending = null;
      fn(value);
      return;
    }
    const scheduled = pending !== null;
    pending = { value };
    if (scheduled) return;
    later(() => {
      if (!pending) return;
      const { value: latest } = pending;
      pending = null;
      last = now();
      fn(latest);
    }, wait);
  };
}
