// Electron's main process: wiring only. What it decides lives in the pure modules beside it, which
// the tests run in Node.
import { BrowserWindow, Menu, app, dialog, ipcMain, nativeTheme, protocol, session, shell } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { UpdateProgress } from '../src/io/platform/updates';
import { Allowlist } from './allowlist';
import { EVENTS } from './channels';
import { CloseGuard } from './close';
import { createHandlers, type DialogFilter, type UpdateOps } from './handlers';
import { menuTemplate } from './menu';
import { OpenedFiles, filesFromArgv } from './opened';
import { APP_SCHEME, APP_URL, contentType, fileForRequest } from './protocol';
import { CHROMIUM_SWITCHES, CSP, WEB_PREFERENCES, mayNavigate, mayUsePermission, newWindow } from './security';
import { applyThemeSource, windowBackground } from './theme';
import { Updates, updatesSupported } from './updates';

/**
 * The update job, only where this install can replace itself: the packaged Windows app that has an
 * update address. Elsewhere the library is never loaded and every update call is refused.
 */
async function createUpdates(
  onProgress: (progress: UpdateProgress) => void,
  releaseClose: () => void,
): Promise<UpdateOps | null> {
  const hasUpdateConfig = await fs.access(path.join(process.resourcesPath, UPDATE_CONFIG)).then(
    () => true,
    () => false,
  );
  if (!updatesSupported({ packaged: app.isPackaged, platform: process.platform, hasUpdateConfig })) return null;
  const { createUpdater } = await import('./updater');
  const job = new Updates(createUpdater(), onProgress);
  return {
    check: () => job.check(),
    download: () => job.download(),
    cancel: () => job.cancel(),
    installOnQuit: () => job.installOnQuit(),
    // The page asked its close question before this call, so the close that follows is not asked again.
    quitAndInstall: () => {
      releaseClose();
      return job.quitAndInstall();
    },
  };
}

/** The page's own folder inside Electron's `userData`; the grants file stays beside it, out of its reach. */
const APP_DATA_FOLDER = 'app-data';
const GRANTS_FILE = 'allowed-paths.json';
/** Written beside the app by the installer build: the project's release address, the only one checked. */
const UPDATE_CONFIG = 'app-update.yml';

for (const name of CHROMIUM_SWITCHES) app.commandLine.appendSwitch(name);
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

if (!app.requestSingleInstanceLock()) app.quit();
else start();

function start(): void {
  let window: BrowserWindow | null = null;
  let opened: OpenedFiles | null = null;
  // Files handed over before the window is ready wait here.
  const early: string[] = filesFromArgv(process.argv, process.cwd(), app.isPackaged);

  app.on('second-instance', (_event, argv, cwd) => {
    const files = filesFromArgv(argv, cwd, app.isPackaged);
    if (opened) void opened.add(files);
    else early.push(...files);
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
  // macOS hands files over with an event, not arguments (configured, not checked).
  app.on('open-file', (event, file) => {
    event.preventDefault();
    if (opened) void opened.add([file]);
    else early.push(file);
  });
  app.on('window-all-closed', () => app.quit());

  void app.whenReady().then(async () => {
    const userData = app.getPath('userData');
    const appData = path.join(userData, APP_DATA_FOLDER);
    await fs.mkdir(appData, { recursive: true });
    const allowlist = await Allowlist.load(appData, path.join(userData, GRANTS_FILE));
    const dist = path.join(app.getAppPath(), 'dist');

    protocol.handle(APP_SCHEME, async (request) => {
      const file = fileForRequest(request.url, dist);
      const body = file && (await fs.readFile(file).catch(() => null));
      if (!file || !body) return new Response('Not found', { status: 404 });
      return new Response(new Uint8Array(body), {
        headers: { 'Content-Type': contentType(file), 'Content-Security-Policy': CSP },
      });
    });
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) =>
      callback(mayUsePermission(permission)),
    );
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => mayUsePermission(permission));

    const win = new BrowserWindow({
      width: 1400,
      height: 900,
      show: false,
      title: 'Boxelino',
      // The system's theme, until the page says what the person chose.
      backgroundColor: windowBackground(nativeTheme.shouldUseDarkColors),
      webPreferences: { ...WEB_PREFERENCES, preload: path.join(__dirname, 'preload.cjs') },
    });
    window = win;
    const followSystem = () => {
      if (!win.isDestroyed()) win.setBackgroundColor(windowBackground(nativeTheme.shouldUseDarkColors));
    };
    nativeTheme.on('updated', followSystem);
    win.once('closed', () => nativeTheme.off('updated', followSystem));
    const contents = win.webContents;
    const send = (channel: string, ...args: unknown[]) => {
      if (!win.isDestroyed()) contents.send(channel, ...args);
    };

    // Leaving the app: no navigation away, no new windows; https and mailto links open outside it.
    contents.on('will-navigate', (event, url) => {
      if (!mayNavigate(url)) event.preventDefault();
    });
    contents.on('will-redirect', (event, url) => {
      if (!mayNavigate(url)) event.preventDefault();
    });
    contents.setWindowOpenHandler(({ url }) => {
      const decision = newWindow(url);
      if (decision.openExternally) void shell.openExternal(decision.openExternally);
      return { action: 'deny' };
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());

    // Close: held while the page says so; a crashed or hung page does not keep the window.
    const guard = new CloseGuard(
      () => send(EVENTS.closeRequested),
      () => win.destroy(),
    );
    win.on('close', (event) => guard.onClose(event));
    contents.on('render-process-gone', () => guard.pageGone());
    win.on('unresponsive', () => guard.setHung(true));
    win.on('responsive', () => guard.setHung(false));
    contents.on('did-start-loading', () => guard.pageLoading());

    opened = new OpenedFiles(
      (file) => allowlist.grant(file),
      () => send(EVENTS.fileOpened),
    );
    void opened.add(early.splice(0));

    const macos = process.platform === 'darwin';
    const updates = await createUpdates(
      (progress) => send(EVENTS.updatesProgress, progress),
      () => guard.allowClose(),
    );
    const handlers = createHandlers({
      allowlist,
      dialogs: {
        open: async (filters: DialogFilter[]) => {
          const result = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
          return result.canceled ? null : (result.filePaths[0] ?? null);
        },
        save: async (defaultPath: string, filters: DialogFilter[]) => {
          const result = await dialog.showSaveDialog(win, { defaultPath, filters });
          return result.canceled || !result.filePath ? null : result.filePath;
        },
        ask: async (message: string) => {
          const result = await dialog.showMessageBox(win, {
            type: 'warning',
            title: 'Boxelino',
            message,
            buttons: ['Yes', 'No'],
            defaultId: 0,
            cancelId: 1,
          });
          return result.response === 0;
        },
      },
      setMenu: (submenus) =>
        Menu.setApplicationMenu(
          Menu.buildFromTemplate(
            menuTemplate(submenus, {
              macos,
              onClick: (id) => send(EVENTS.menuClick, id),
            }) as Electron.MenuItemConstructorOptions[],
          ),
        ),
      setTheme: (source) => applyThemeSource(nativeTheme, win, source),
      holdClose: () => guard.hold(),
      closeAnswer: (close) => guard.answer(close),
      takeOpenedFiles: () => opened!.take(),
      updates,
    });
    for (const channel of handlers.channels) {
      ipcMain.handle(channel, (event, ...args: unknown[]) =>
        handlers.handle(
          channel,
          { url: event.senderFrame?.url ?? '', isMainFrame: event.senderFrame === contents.mainFrame },
          args,
        ),
      );
    }

    // No menu until the page sends its own (the default one has developer tools and reload).
    Menu.setApplicationMenu(null);
    win.once('ready-to-show', () => win.show());
    await win.loadURL(APP_URL);
  });
}
