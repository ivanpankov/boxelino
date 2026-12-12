import { promises as fs } from 'node:fs';
import type { ThemeSource } from '../src/app/Theme';
import type { FileFilter } from '../src/io/platform/Platform';
import type { NativeSubmenu } from '../src/ui/nativeMenu';
import type { Allowlist } from './allowlist';
import { INVOKE, type InvokeChannel } from './channels';
import { parseSubmenus } from './menu';
import { isAppUrl } from './protocol';
import { parseThemeSource } from './theme';
import type { Updates } from './updates';

/** A filter as Electron's dialogs take it: extensions without the dot. */
export interface DialogFilter {
  name: string;
  extensions: string[];
}

/** The native dialogs, attached to the main window (`main.ts`). */
export interface Dialogs {
  open(filters: DialogFilter[]): Promise<string | null>;
  save(defaultPath: string, filters: DialogFilter[]): Promise<string | null>;
  ask(message: string): Promise<boolean>;
}

/** What the page may ask of the update job (`Updates`); none of it takes an argument from the page. */
export type UpdateOps = Pick<Updates, 'check' | 'download' | 'cancel' | 'installOnQuit' | 'quitAndInstall'>;

/** What the handlers need from the shell around them. */
export interface HandlerDeps {
  allowlist: Allowlist;
  dialogs: Dialogs;
  setMenu(submenus: NativeSubmenu[]): void;
  setTheme(source: ThemeSource): void;
  holdClose(): void;
  closeAnswer(close: boolean): void;
  takeOpenedFiles(): string[];
  /** The update job, or none when this install cannot update itself (every update call is then refused). */
  updates?: UpdateOps | null;
}

/** Who sent a call: the URL of the sending frame and whether it is the main window's top frame. */
export interface Sender {
  url: string;
  isMainFrame: boolean;
}

/**
 * The main process's side of the bridge: one handler per channel. Each call is refused unless it
 * comes from the main window's top frame on `app://`; each argument is checked; each path goes
 * through the allowlist, and the resolved path is the one used.
 */
export function createHandlers(deps: HandlerDeps) {
  const { allowlist } = deps;
  const file = (v: unknown) => allowlist.check(text(v));
  const updates = (): UpdateOps => {
    if (!deps.updates) throw new Error('Refused: this install cannot update itself');
    return deps.updates;
  };

  const table: Record<InvokeChannel, (...args: unknown[]) => Promise<unknown>> = {
    [INVOKE.appDataDir]: async () => allowlist.folder,

    [INVOKE.pickOpen]: async (filters) => {
      const path = await deps.dialogs.open(dialogFilters(filters));
      if (path !== null) await allowlist.grant(path);
      return path;
    },
    [INVOKE.pickSave]: async (name, filters) => {
      const path = await deps.dialogs.save(text(name), dialogFilters(filters));
      if (path !== null) await allowlist.grant(path);
      return path;
    },
    [INVOKE.ask]: async (message) => deps.dialogs.ask(text(message)),

    [INVOKE.readFile]: async (path) => {
      const buffer = await fs.readFile(await file(path));
      return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    },
    [INVOKE.writeFile]: async (path, data) => fs.writeFile(await file(path), bytes(data)),
    [INVOKE.exists]: async (path) =>
      fs.access(await file(path)).then(
        () => true,
        () => false,
      ),
    [INVOKE.rename]: async (from, to) => {
      const [a, b] = [await file(from), await file(to)];
      await fs.rename(a, b);
    },
    [INVOKE.remove]: async (path) => fs.rm(await file(path)),
    [INVOKE.mkdir]: async (path) => {
      await fs.mkdir(await allowlist.check(text(path), { inAppData: true }), { recursive: true });
    },
    [INVOKE.readDir]: async (path) => {
      const entries = await fs.readdir(await allowlist.check(text(path), { inAppData: true }), { withFileTypes: true });
      return entries.filter((e) => e.isFile()).map((e) => e.name);
    },

    [INVOKE.setMenu]: async (submenus) => deps.setMenu(parseSubmenus(submenus)),
    [INVOKE.setTheme]: async (source) => deps.setTheme(parseThemeSource(source)),
    [INVOKE.holdClose]: async () => deps.holdClose(),
    [INVOKE.closeAnswer]: async (close) => deps.closeAnswer(close === true),
    [INVOKE.takeOpenedFiles]: async () => deps.takeOpenedFiles(),

    [INVOKE.updatesSupported]: async () => !!deps.updates,
    [INVOKE.updatesCheck]: async () => updates().check(),
    [INVOKE.updatesDownload]: async () => updates().download(),
    [INVOKE.updatesCancel]: async () => updates().cancel(),
    [INVOKE.updatesInstallOnQuit]: async () => {
      if (!updates().installOnQuit()) throw new Error('No update downloaded');
    },
    [INVOKE.updatesQuitAndInstall]: async () => {
      if (!updates().quitAndInstall()) throw new Error('No update downloaded');
    },
  };

  return {
    /** Every channel handled. */
    channels: Object.keys(table) as InvokeChannel[],
    /** Runs `channel` for `sender` with the call's arguments. */
    handle(channel: string, sender: Sender, args: unknown[]): Promise<unknown> {
      if (!trusted(sender)) return Promise.reject(new Error('Refused: not the app window'));
      const handler = table[channel as InvokeChannel];
      if (!handler) return Promise.reject(new Error(`Unknown channel: ${channel}`));
      return handler(...args);
    },
  };
}

/** Only the main window's own page may call. */
export function trusted(sender: Sender): boolean {
  return sender.isMainFrame && isAppUrl(sender.url);
}

function text(v: unknown): string {
  if (typeof v !== 'string' || v.length > 4096) throw new Error('Expected a string');
  return v;
}

function bytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  throw new Error('Expected bytes');
}

/** The page's filters (`.boxe`) as Electron's (`boxe`). */
function dialogFilters(v: unknown): DialogFilter[] {
  if (!Array.isArray(v)) throw new Error('Expected filters');
  return v.map((f: Partial<FileFilter>) => {
    if (typeof f?.description !== 'string' || !Array.isArray(f.extensions)) throw new Error('Expected a filter');
    return { name: f.description, extensions: f.extensions.map((e) => text(e).replace(/^\./, '')) };
  });
}
