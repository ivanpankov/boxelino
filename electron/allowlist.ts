import { promises as fs } from 'node:fs';
import nodePath from 'node:path';

type PlatformPath = typeof nodePath;

/**
 * Which paths the page may reach: the app data folder and everything under it, each path the person
 * picked in a dialog, and each file the operating system handed over. Grants are saved, so recent
 * files open after a restart.
 *
 * Every path is made absolute and resolved through symbolic links before it is checked, so `..`
 * and links cannot leave what was allowed. The grants file lives outside the app data folder, so
 * the page cannot write grants for itself.
 */
export class Allowlist {
  private readonly granted = new Set<string>();

  private constructor(
    private readonly appData: string,
    private readonly grantsFile: string,
    private readonly path: PlatformPath,
    private readonly caseInsensitive: boolean,
  ) {}

  /**
   * The allowlist for `appData`, with the grants saved in `grantsFile` (which must not be inside
   * `appData`). A missing or unreadable grants file starts empty.
   */
  static async load(
    appData: string,
    grantsFile: string,
    { path = nodePath, caseInsensitive = process.platform === 'win32' || process.platform === 'darwin' } = {},
  ): Promise<Allowlist> {
    const list = new Allowlist(
      await realOrResolved(path.resolve(appData), path),
      path.resolve(grantsFile),
      path,
      caseInsensitive,
    );
    if (list.inside(list.key(list.grantsFile), list.key(list.appData))) {
      throw new Error('The grants file must be outside the app data folder.');
    }
    try {
      const saved: unknown = JSON.parse(await fs.readFile(list.grantsFile, 'utf8'));
      if (Array.isArray(saved))
        for (const p of saved) if (typeof p === 'string' && path.isAbsolute(p)) list.granted.add(p);
    } catch {
      // No grants yet, or a damaged file: start with none.
    }
    return list;
  }

  /** The app data folder the page works in, resolved. */
  get folder(): string {
    return this.appData;
  }

  /** Allows `path` (a file the person picked or the system handed over) from now on, and saves it. */
  async grant(path: string): Promise<void> {
    const absolute = this.absolute(path);
    const before = this.granted.size;
    this.granted.add(this.key(absolute));
    this.granted.add(this.key(await realOrResolved(absolute, this.path)));
    if (this.granted.size !== before) await this.save();
  }

  /**
   * The resolved path to use for a file operation on `path`, or an error if it is not allowed.
   * `inAppData` limits it to the app data folder (as listing a folder is).
   */
  async check(path: string, { inAppData = false } = {}): Promise<string> {
    const absolute = this.absolute(path);
    const real = await realOrResolved(absolute, this.path);
    const appData = this.key(this.appData);
    if (this.inside(this.key(real), appData)) return real;
    // A granted file counts by the path it was granted as and by where it really is, so a link the
    // person picked works; nothing under it does (grants are files, not folders).
    if (!inAppData && (this.granted.has(this.key(absolute)) || this.granted.has(this.key(real)))) return real;
    throw new Error(`Not allowed: ${path}`);
  }

  private absolute(path: string): string {
    if (typeof path !== 'string' || !this.path.isAbsolute(path))
      throw new Error(`Not an absolute path: ${String(path)}`);
    return this.path.resolve(path);
  }

  private key(path: string): string {
    return this.caseInsensitive ? path.toLowerCase() : path;
  }

  /** True when `path` is `folder` or under it (both keys). */
  private inside(path: string, folder: string): boolean {
    return path === folder || path.startsWith(folder.endsWith(this.path.sep) ? folder : folder + this.path.sep);
  }

  private async save(): Promise<void> {
    const temp = `${this.grantsFile}.tmp`;
    await fs.mkdir(this.path.dirname(this.grantsFile), { recursive: true });
    await fs.writeFile(temp, JSON.stringify([...this.granted]));
    await fs.rename(temp, this.grantsFile);
  }
}

/**
 * Where `path` really is: its real path when it exists, else its parent's real path with its name
 * (a file about to be written), walking up as far as needed.
 */
async function realOrResolved(path: string, p: PlatformPath): Promise<string> {
  try {
    return await fs.realpath(path);
  } catch {
    const parent = p.dirname(path);
    if (parent === path) return path;
    return p.join(await realOrResolved(parent, p), p.basename(path));
  }
}
