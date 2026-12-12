/**
 * The one list of IPC channels between the page's bridge and the main process. The preload invokes
 * only these, and the main process handles only these.
 */
export const INVOKE = {
  appDataDir: 'desktop:appDataDir',
  pickOpen: 'desktop:pickOpen',
  pickSave: 'desktop:pickSave',
  ask: 'desktop:ask',
  readFile: 'desktop:readFile',
  writeFile: 'desktop:writeFile',
  exists: 'desktop:exists',
  rename: 'desktop:rename',
  remove: 'desktop:remove',
  mkdir: 'desktop:mkdir',
  readDir: 'desktop:readDir',
  setMenu: 'desktop:setMenu',
  setTheme: 'desktop:setTheme',
  /** The page holds closes from now on (it has a `mayClose`). */
  holdClose: 'desktop:holdClose',
  /** The page's answer to `closeRequested`: true closes the window. */
  closeAnswer: 'desktop:closeAnswer',
  takeOpenedFiles: 'desktop:takeOpenedFiles',
  /** Whether this install can update itself. The calls below are refused when it cannot. */
  updatesSupported: 'desktop:updatesSupported',
  updatesCheck: 'desktop:updatesCheck',
  updatesDownload: 'desktop:updatesDownload',
  updatesCancel: 'desktop:updatesCancel',
  updatesInstallOnQuit: 'desktop:updatesInstallOnQuit',
  updatesQuitAndInstall: 'desktop:updatesQuitAndInstall',
} as const;

/** Messages from the main process to the page. */
export const EVENTS = {
  menuClick: 'desktop:menuClick',
  closeRequested: 'desktop:closeRequested',
  fileOpened: 'desktop:fileOpened',
  updatesProgress: 'desktop:updatesProgress',
} as const;

export type InvokeChannel = (typeof INVOKE)[keyof typeof INVOKE];
