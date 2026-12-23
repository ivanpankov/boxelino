import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createBridge } from '../electron/bridge';
import { EVENTS, INVOKE } from '../electron/channels';
import { createHandlers } from '../electron/handlers';
import { contentType, fileForRequest } from '../electron/protocol';
import {
  CHROMIUM_SWITCHES,
  CSP,
  WEB_PREFERENCES,
  mayNavigate,
  mayUsePermission,
  newWindow,
} from '../electron/security';
import type { Allowlist } from '../electron/allowlist';
import { GUIDE_URL } from '../src/app/guide';

/**
 * Least privilege for the desktop app. Any change to what the page can reach shows here as a failing
 * test, to be made on purpose.
 */

/** The bridge's operations, listed exactly. */
const BRIDGE_KEYS = [
  'appDataDir',
  'sep',
  'pickOpen',
  'pickSave',
  'ask',
  'readFile',
  'writeFile',
  'exists',
  'rename',
  'remove',
  'mkdir',
  'readDir',
  'setMenu',
  'onMenuClick',
  'setTheme',
  'onCloseRequested',
  'takeOpenedFiles',
  'onFileOpened',
  'updatesSupported',
  'updatesCheck',
  'updatesDownload',
  'updatesCancel',
  'updatesInstallOnQuit',
  'updatesQuitAndInstall',
  'onUpdateProgress',
];

/** A bridge that records every channel it invokes or listens on. */
function recordedBridge() {
  const invoked = new Set<string>();
  const listened = new Map<string, () => void>();
  const bridge = createBridge(
    async (channel) => void invoked.add(channel),
    (channel, listener) => void listened.set(channel, listener),
    'linux',
  );
  return { bridge, invoked, listened };
}

describe('the bridge (No other access)', () => {
  it('exposes exactly the named desktop operations, and cannot be changed by the page', () => {
    const { bridge } = recordedBridge();
    expect(Object.keys(bridge).sort()).toEqual([...BRIDGE_KEYS].sort());
    expect(Object.isFrozen(bridge)).toBe(true);
  });

  it('uses exactly the channels the main process handles, and names none itself', async () => {
    const { bridge, invoked, listened } = recordedBridge();
    // Call every operation once.
    await bridge.appDataDir();
    await bridge.pickOpen([]);
    await bridge.pickSave('a', []);
    await bridge.ask('?');
    await bridge.readFile('/a');
    await bridge.writeFile('/a', new Uint8Array());
    await bridge.exists('/a');
    await bridge.rename('/a', '/b');
    await bridge.remove('/a');
    await bridge.mkdir('/a');
    await bridge.readDir('/a');
    await bridge.setMenu([]);
    await bridge.setTheme('system');
    bridge.onMenuClick(() => {});
    bridge.onCloseRequested(async () => true);
    await bridge.takeOpenedFiles();
    bridge.onFileOpened(() => {});
    await bridge.updatesSupported();
    await bridge.updatesCheck();
    await bridge.updatesDownload();
    await bridge.updatesCancel();
    await bridge.updatesInstallOnQuit();
    await bridge.updatesQuitAndInstall();
    bridge.onUpdateProgress(() => {});
    // The answer to a close request goes back on its own channel.
    listened.get(EVENTS.closeRequested)!();
    await new Promise((r) => setTimeout(r, 0));

    const handled = createHandlers({} as never).channels;
    expect([...invoked].sort()).toEqual([...handled].sort());
    expect([...handled].sort()).toEqual(Object.values(INVOKE).sort());
    expect([...listened.keys()].sort()).toEqual(Object.values(EVENTS).sort());
  });

  it('refuses any channel the main process does not handle, even from the app window', async () => {
    const handlers = createHandlers({ allowlist: {} as Allowlist } as never);
    await expect(
      handlers.handle('desktop:openExternal', { url: 'app://boxelino/', isMainFrame: true }, []),
    ).rejects.toThrow('Unknown channel');
  });
});

describe('the window', () => {
  it('runs the page isolated, sandboxed, without Node, with the same-origin policy', () => {
    expect(WEB_PREFERENCES).toEqual({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
    });
    expect(Object.isFrozen(WEB_PREFERENCES)).toBe(true);
  });

  it('sends a Content Security Policy that allows only the app and its three connections', () => {
    expect(CSP.split('; ')).toEqual([
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self' https://api.anthropic.com ws://127.0.0.1:* https://raw.githubusercontent.com/ivanpankov/boxelino-textures/",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ]);
    expect(CSP).not.toMatch(/unsafe-(eval|inline)/);
  });

  it('allows the textures repository by its folder, not the host, so no other repository can be reached', () => {
    const connect = CSP.split('; ').find((d) => d.startsWith('connect-src'))!;
    const sources = connect.split(' ').slice(1);
    const github = sources.filter((s) => s.includes('githubusercontent.com'));
    expect(github).toEqual(['https://raw.githubusercontent.com/ivanpankov/boxelino-textures/']);
    expect(github[0]!.endsWith('/')).toBe(true); // a source that ends in / matches by path prefix
    expect(sources).not.toContain('https://raw.githubusercontent.com');
    expect(sources.some((s) => s === '*' || (s.startsWith('https:') && s.endsWith('*')))).toBe(false);
  });

  it('sets only the software WebGL fallback among Chromium switches', () => {
    expect(CHROMIUM_SWITCHES).toEqual(['enable-unsafe-swiftshader']);
    expect(Object.isFrozen(CHROMIUM_SWITCHES)).toBe(true);
  });

  it('denies every permission', () => {
    for (const p of [
      'media',
      'notifications',
      'geolocation',
      'clipboard-read',
      'openExternal',
      'fileSystem',
      'hid',
      'usb',
    ]) {
      expect(mayUsePermission(p), p).toBe(false);
    }
  });
});

describe('leaving the app (Leaving the app)', () => {
  it('navigates only within the app', () => {
    expect(mayNavigate('app://boxelino/index.html')).toBe(true);
    for (const url of [
      'https://example.com/',
      'http://localhost:5173/',
      'file:///etc/passwd',
      'app://other/index.html',
      'javascript:alert(1)',
      'nonsense',
    ]) {
      expect(mayNavigate(url), url).toBe(false);
    }
  });

  it('hands the user guide to the person’s browser', () => {
    expect(newWindow(GUIDE_URL)).toEqual({ action: 'deny', openExternally: GUIDE_URL });
  });

  it('hands an email address to the person’s mail app', () => {
    expect(newWindow('mailto:support@boxelino.com')).toEqual({
      action: 'deny',
      openExternally: 'mailto:support@boxelino.com',
    });
  });

  it('opens no new window: an https link goes to the browser, other kinds are dropped', () => {
    expect(newWindow('https://www.anthropic.com/')).toEqual({
      action: 'deny',
      openExternally: 'https://www.anthropic.com/',
    });
    for (const url of [
      'http://example.com/',
      'file:///C:/Windows/System32/calc.exe',
      'app://boxelino/index.html',
      'javascript:alert(1)',
      'smb://host/share',
      'nonsense',
    ]) {
      expect(newWindow(url), url).toEqual({ action: 'deny' });
    }
  });
});

describe('the app:// scheme', () => {
  const dist = '/opt/boxelino/dist';
  const file = (url: string) => fileForRequest(url, dist, path.posix);

  it('serves the files of dist/', () => {
    expect(file('app://boxelino/')).toBe('/opt/boxelino/dist/index.html');
    expect(file('app://boxelino/index.html')).toBe('/opt/boxelino/dist/index.html');
    expect(file('app://boxelino/assets/index-V76PP9Vr.js')).toBe('/opt/boxelino/dist/assets/index-V76PP9Vr.js');
    expect(contentType('/x/index.html')).toBe('text/html; charset=utf-8');
    expect(contentType('/x/a.js')).toBe('text/javascript; charset=utf-8');
    expect(contentType('/x/a.unknown')).toBe('application/octet-stream');
  });

  it('keeps a URL whose dots the URL parser resolves inside dist/', () => {
    // The parser turns these into /package.json: a (missing) file of dist/, so not found.
    expect(file('app://boxelino/../package.json')).toBe('/opt/boxelino/dist/package.json');
    expect(file('app://boxelino/%2e%2e/package.json')).toBe('/opt/boxelino/dist/package.json');
  });

  it('serves nothing outside dist/, nor for another host', () => {
    for (const url of [
      'app://boxelino/assets/%2e%2e%2f%2e%2e%2fpackage.json',
      'app://boxelino/..%5c..%5cpackage.json',
      'app://boxelino/%00index.html',
      'app://boxelino/%E0%A4%A',
      'app://other/index.html',
      'https://boxelino/index.html',
    ]) {
      expect(file(url), url).toBeNull();
    }
  });
});
