import { promises as fs } from 'node:fs';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

type PlatformPath = typeof nodePath;

/**
 * The files named on a command line: the executable dropped, flags ignored, and, unpackaged, the
 * app's own path (the first argument that is not a flag, wherever Chromium's switches put it) dropped
 * too; relative paths made absolute against `cwd`, `file://` URIs (from Linux file managers) made
 * paths, other URLs dropped. Windows and Linux hand files over this way, at start-up and in a second
 * launch.
 */
export function filesFromArgv(
  argv: readonly string[],
  cwd: string,
  isPackaged: boolean,
  path: PlatformPath = nodePath,
): string[] {
  const args = argv.slice(1).filter((a) => a !== '' && !a.startsWith('-'));
  return (isPackaged ? args : args.slice(1)).flatMap((a) => {
    // Linux file managers hand over `file://` URIs (the desktop entry's `%U`); other URLs are not files.
    if (a.startsWith('file://')) {
      try {
        return [fileURLToPath(a, { windows: path.sep === '\\' })];
      } catch {
        return [];
      }
    }
    return /^[a-z][a-z0-9+.-]+:\/\//i.test(a) ? [] : [path.resolve(cwd, a)];
  });
}

/**
 * Files the operating system handed over, waiting for the page: each is allowed before it is
 * queued, the page is told, and it takes them once (`takeOpenedFiles`). Only existing files are
 * taken: a folder or a missing path on the command line is neither allowed nor queued.
 */
export class OpenedFiles {
  private queue: string[] = [];
  private pending: Promise<void> = Promise.resolve();

  constructor(
    private readonly grant: (path: string) => Promise<void>,
    private readonly notify: () => void,
    private readonly isFile: (path: string) => Promise<boolean> = isExistingFile,
  ) {}

  /** Allows and queues `paths`, in order, then tells the page. */
  add(paths: readonly string[]): Promise<void> {
    if (paths.length === 0) return this.pending;
    this.pending = this.pending.then(async () => {
      let added = false;
      for (const p of paths) {
        if (!(await this.isFile(p))) continue;
        await this.grant(p);
        this.queue.push(p);
        added = true;
      }
      if (added) this.notify();
    });
    return this.pending;
  }

  /** The files queued so far; the queue is then empty. */
  take(): string[] {
    const taken = this.queue;
    this.queue = [];
    return taken;
  }
}

async function isExistingFile(path: string): Promise<boolean> {
  return fs.stat(path).then(
    (s) => s.isFile(),
    () => false,
  );
}
