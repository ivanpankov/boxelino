// The preload: it runs sandboxed beside the page and puts the bridge on the page's global object. The
// page gets only the bridge's operations; Electron's event objects never reach it.
import { contextBridge, ipcRenderer } from 'electron';
import { BRIDGE_GLOBAL } from '../src/io/platform/desktopBridge';
import { createBridge } from './bridge';

contextBridge.exposeInMainWorld(
  BRIDGE_GLOBAL,
  createBridge(
    (channel, ...args) => ipcRenderer.invoke(channel, ...args),
    (channel, listener) => void ipcRenderer.on(channel, (_event, ...args: unknown[]) => listener(...args)),
    process.platform,
  ),
);
