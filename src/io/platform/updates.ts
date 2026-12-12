/**
 * What the page and the desktop shell say to each other about updating the app. Plain data only: the
 * shell turns the updater library's events into these, and the page never sees the library. The page
 * names no address or file; the shell knows the one place it looks.
 */

/** Where the shell's update job stands. */
export type UpdateState = 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded';

/** What a check found. `state` answers a check made while another job runs. */
export type CheckResult =
  | { result: 'newest' }
  | { result: 'available'; version: string }
  | { result: 'failed' }
  | { result: 'state'; state: UpdateState; version: string | null };

/** How a download ended. `state` answers a call made when there is nothing to download. */
export type DownloadResult =
  | { result: 'done' }
  | { result: 'cancelled' }
  | { result: 'failed' }
  | { result: 'checksum' }
  | { result: 'state'; state: UpdateState; version: string | null };

/** How far a download has got. `percent` is 0 to 100. */
export interface UpdateProgress {
  percent: number;
  transferred: number;
  total: number;
}

/** What the page can ask about updating, whether it is the shell's bridge or a test's scripted one. */
export interface UpdateService {
  /** True when this install can replace itself: the packaged Windows app. Every other call needs it. */
  supported(): Promise<boolean>;
  check(): Promise<CheckResult>;
  /** Downloads the update the last check found; resolves when it has ended, one way or another. */
  download(): Promise<DownloadResult>;
  /** Stops a running download. */
  cancel(): Promise<void>;
  /** Installs the downloaded update when the app next quits. */
  installOnQuit(): Promise<void>;
  /** Quits, installs the downloaded update and starts the new version. The page asks its close question first. */
  quitAndInstall(): Promise<void>;
  /** Calls `handler` with the progress of each download, a few times a second at most. */
  onProgress(handler: (progress: UpdateProgress) => void): void;
}
