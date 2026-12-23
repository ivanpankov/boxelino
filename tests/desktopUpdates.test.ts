import { describe, expect, it } from 'vitest';
import { createBridge } from '../electron/bridge';
import { EVENTS, INVOKE } from '../electron/channels';
import { CloseGuard } from '../electron/close';
import { type UpdateOps, createHandlers } from '../electron/handlers';
import {
  DownloadError,
  type DownloadFailure,
  type Updater,
  Updates,
  downloadFailure,
  throttled,
  updatesSupported,
} from '../electron/updates';
import type { UpdateProgress } from '../src/io/platform/updates';

/**
 * The shell's update job, with a scripted updater in place of the library: what the person is told
 * after a check, a download, a cancel, and the calls made in the wrong state.
 */

/** A scripted updater: each call answers from the script and is recorded. */
class ScriptedUpdater implements Updater {
  calls: string[] = [];
  /** What the next check finds: a version, null for none, or an Error. */
  found: string | null | Error = null;
  /** How the next download ends: nothing for success, or a failure. */
  fails: DownloadFailure | null = null;
  /** When set, the download waits for this to be called. */
  private release: (() => void) | null = null;
  holdDownload = false;
  progress: UpdateProgress[] = [{ percent: 50, transferred: 5, total: 10 }];

  async check() {
    this.calls.push('check');
    if (this.found instanceof Error) throw this.found;
    return this.found;
  }

  async download(onProgress: (p: UpdateProgress) => void) {
    this.calls.push('download');
    for (const p of this.progress) onProgress(p);
    if (this.holdDownload) {
      await new Promise<void>((resolve) => (this.release = resolve));
      if (this.fails === 'cancelled') throw new DownloadError('cancelled');
    }
    if (this.fails) throw new DownloadError(this.fails);
  }

  cancel() {
    this.calls.push('cancel');
    this.fails = 'cancelled';
    this.release?.();
  }

  installOnQuit() {
    this.calls.push('installOnQuit');
  }

  quitAndInstall() {
    this.calls.push('quitAndInstall');
  }
}

function job() {
  const updater = new ScriptedUpdater();
  const progress: UpdateProgress[] = [];
  return { updater, progress, updates: new Updates(updater, (p) => progress.push(p)) };
}

describe('Check on request', () => {
  it('says the newest version is installed when there is nothing newer', async () => {
    const { updates, updater } = job();
    expect(await updates.check()).toEqual({ result: 'newest' });
    expect(updates.state).toBe('idle');
    expect(updater.calls).toEqual(['check']);
  });

  it('names a newer version and waits for the person: nothing is downloaded', async () => {
    const { updates, updater } = job();
    updater.found = '1.3.0';
    expect(await updates.check()).toEqual({ result: 'available', version: '1.3.0' });
    expect(updates.state).toBe('available');
    expect(updater.calls).toEqual(['check']);
  });

  it('reports a check that cannot be made, such as offline or a release without latest.yml, as failed and never as newest', async () => {
    const { updates, updater } = job();
    updater.found = new Error('ERR_UPDATER_CHANNEL_FILE_NOT_FOUND');
    expect(await updates.check()).toEqual({ result: 'failed' });
    expect(updates.state).toBe('idle');
    updater.found = new Error('net::ERR_INTERNET_DISCONNECTED');
    expect(await updates.check()).toEqual({ result: 'failed' });
  });

  it('can be asked again after a failure or a find', async () => {
    const { updates, updater } = job();
    updater.found = new Error('offline');
    await updates.check();
    updater.found = '1.3.0';
    expect(await updates.check()).toEqual({ result: 'available', version: '1.3.0' });
    updater.found = null;
    expect(await updates.check()).toEqual({ result: 'newest' });
  });
});

describe('Download only after a yes', () => {
  it('downloads nothing until asked, reports progress, and ends downloaded', async () => {
    const { updates, updater, progress } = job();
    updater.found = '1.3.0';
    await updates.check();
    expect(updater.calls).not.toContain('download');
    expect(await updates.download()).toEqual({ result: 'done' });
    expect(updates.state).toBe('downloaded');
    expect(progress).toEqual([{ percent: 50, transferred: 5, total: 10 }]);
  });

  it('does not download when nothing was found', async () => {
    const { updates, updater } = job();
    expect(await updates.download()).toEqual({ result: 'state', state: 'idle', version: null });
    expect(updater.calls).toEqual([]);
  });

  it('stops on cancel, leaves the update on offer, and offers it to a retry', async () => {
    const { updates, updater } = job();
    updater.found = '1.3.0';
    updater.holdDownload = true;
    await updates.check();
    const download = updates.download();
    await Promise.resolve();
    updates.cancel();
    expect(await download).toEqual({ result: 'cancelled' });
    expect(updates.state).toBe('available');
    updater.holdDownload = false;
    updater.fails = null;
    expect(await updates.download()).toEqual({ result: 'done' });
  });

  it('ignores a cancel when nothing is downloading', async () => {
    const { updates, updater } = job();
    updates.cancel();
    updater.found = '1.3.0';
    await updates.check();
    updates.cancel();
    expect(updater.calls).toEqual(['check']);
  });

  it('answers a second check during a download with the state, and starts no second job', async () => {
    const { updates, updater } = job();
    updater.found = '1.3.0';
    updater.holdDownload = true;
    await updates.check();
    const download = updates.download();
    await Promise.resolve();
    expect(await updates.check()).toEqual({ result: 'state', state: 'downloading', version: '1.3.0' });
    expect(await updates.download()).toEqual({ result: 'state', state: 'downloading', version: '1.3.0' });
    expect(updater.calls.filter((c) => c === 'check' || c === 'download')).toEqual(['check', 'download']);
    updates.cancel();
    await download;
  });

  it('answers a check after the download with the downloaded state', async () => {
    const { updates, updater } = job();
    updater.found = '1.3.0';
    await updates.check();
    await updates.download();
    expect(await updates.check()).toEqual({ result: 'state', state: 'downloaded', version: '1.3.0' });
  });
});

describe('Only a verified download is installed', () => {
  it.each(['checksum', 'failed'] as const)('reports %s, installs nothing, and offers a retry', async (kind) => {
    const { updates, updater } = job();
    updater.found = '1.3.0';
    updater.fails = kind;
    await updates.check();
    expect(await updates.download()).toEqual({ result: kind });
    expect(updates.state).toBe('available');
    expect(updates.installOnQuit()).toBe(false);
    expect(updates.quitAndInstall()).toBe(false);
    expect(updater.calls).not.toContain('installOnQuit');
    expect(updater.calls).not.toContain('quitAndInstall');
  });

  it('reports a download that fails in some other way as failed', async () => {
    const { updates, updater } = job();
    updater.found = '1.3.0';
    updater.download = async () => {
      throw new Error('ECONNRESET');
    };
    await updates.check();
    expect(await updates.download()).toEqual({ result: 'failed' });
  });

  it('turns the library’s errors into the page’s three reasons', () => {
    const coded = (code: string) => Object.assign(new Error('x'), { code });
    expect(downloadFailure(coded('ERR_CHECKSUM_MISMATCH'), false).kind).toBe('checksum');
    expect(downloadFailure(coded('ECONNRESET'), false).kind).toBe('failed');
    expect(downloadFailure(new Error('x'), false).kind).toBe('failed');
    expect(downloadFailure(null, false).kind).toBe('failed');
    expect(downloadFailure(coded('ERR_CHECKSUM_MISMATCH'), true).kind).toBe('cancelled');
  });
});

describe('Install with a restart', () => {
  it('installs on quit or quits and installs, only once a download is complete', async () => {
    const { updates, updater } = job();
    updater.found = '1.3.0';
    expect(updates.installOnQuit()).toBe(false);
    await updates.check();
    expect(updates.quitAndInstall()).toBe(false);
    await updates.download();
    expect(updates.installOnQuit()).toBe(true);
    expect(updates.quitAndInstall()).toBe(true);
    expect(updater.calls).toEqual(['check', 'download', 'installOnQuit', 'quitAndInstall']);
  });
});

describe('Only where the app can replace itself', () => {
  const win = { packaged: true, platform: 'win32', hasUpdateConfig: true };

  it('is true for the packaged Windows app that has an update address', () => {
    expect(updatesSupported(win)).toBe(true);
  });

  it.each([
    ['started from source', { ...win, packaged: false }],
    ['a folder-only build with no address', { ...win, hasUpdateConfig: false }],
    ['Linux', { ...win, platform: 'linux' }],
    ['macOS', { ...win, platform: 'darwin' }],
  ])('is false for %s', (_name, facts) => {
    expect(updatesSupported(facts)).toBe(false);
  });
});

describe('progress reaches the page a few times a second at most', () => {
  it('passes the first value at once, then the latest of each burst after the interval', () => {
    let clock = 0;
    const timers: { at: number; run: () => void }[] = [];
    const seen: number[] = [];
    const send = throttled<number>(
      (n) => seen.push(n),
      250,
      () => clock,
      (run, ms) => timers.push({ at: clock + ms, run }),
    );
    const advance = (to: number) => {
      clock = to;
      for (const t of timers.filter((t) => t.at <= clock)) {
        timers.splice(timers.indexOf(t), 1);
        t.run();
      }
    };
    send(1);
    send(2);
    send(3);
    expect(seen).toEqual([1]);
    advance(250);
    expect(seen).toEqual([1, 3]);
    send(4); // inside the interval again
    advance(499);
    expect(seen).toEqual([1, 3]);
    advance(500);
    expect(seen).toEqual([1, 3, 4]);
    advance(800);
    send(5); // quiet for a while: at once
    expect(seen).toEqual([1, 3, 4, 5]);
  });
});

describe('the bridge’s update operations', () => {
  const APP = { url: 'app://boxelino/index.html', isMainFrame: true };

  /** Handlers over a job that records what each call was given. */
  function wired(supported: boolean) {
    const given: unknown[][] = [];
    const record =
      (name: string, result: unknown = undefined) =>
      (...args: unknown[]) => {
        given.push([name, ...args]);
        return result;
      };
    const ops = {
      check: async (...a: unknown[]) => record('check', { result: 'newest' })(...a),
      download: async (...a: unknown[]) => record('download', { result: 'done' })(...a),
      cancel: record('cancel'),
      installOnQuit: record('installOnQuit', true),
      quitAndInstall: record('quitAndInstall', true),
    } as unknown as UpdateOps;
    const handlers = createHandlers({ updates: supported ? ops : null } as never);
    return { handlers, given, call: (channel: string, ...args: unknown[]) => handlers.handle(channel, APP, args) };
  }

  const UPDATE_CHANNELS = [
    INVOKE.updatesCheck,
    INVOKE.updatesDownload,
    INVOKE.updatesCancel,
    INVOKE.updatesInstallOnQuit,
    INVOKE.updatesQuitAndInstall,
  ];

  it('answers whether this install can update itself', async () => {
    expect(await wired(true).call(INVOKE.updatesSupported)).toBe(true);
    expect(await wired(false).call(INVOKE.updatesSupported)).toBe(false);
  });

  it('refuses every other update call when it cannot', async () => {
    const { call, given } = wired(false);
    for (const channel of UPDATE_CHANNELS) await expect(call(channel), channel).rejects.toThrow('Refused');
    expect(given).toEqual([]);
  });

  it('passes nothing the page supplies to the update job: no address, path or version', async () => {
    const { call, given } = wired(true);
    for (const channel of UPDATE_CHANNELS)
      await call(channel, 'https://evil.example/latest.yml', '/etc/passwd', { url: 'x' });
    expect(given.map((g) => g.length)).toEqual([1, 1, 1, 1, 1]);
  });

  it('refuses a call from another frame or page, even when updates are supported', async () => {
    const { handlers } = wired(true);
    for (const sender of [
      { url: APP.url, isMainFrame: false },
      { url: 'https://evil.example/', isMainFrame: true },
    ])
      await expect(handlers.handle(INVOKE.updatesCheck, sender, [])).rejects.toThrow('Refused');
  });

  it('says when there is nothing downloaded to install', async () => {
    const ops = { installOnQuit: () => false, quitAndInstall: () => false } as unknown as UpdateOps;
    const handlers = createHandlers({ updates: ops } as never);
    for (const channel of [INVOKE.updatesInstallOnQuit, INVOKE.updatesQuitAndInstall])
      await expect(handlers.handle(channel, APP, []), channel).rejects.toThrow('No update downloaded');
  });

  it('carries the results and the progress events to the page through the preload bridge', async () => {
    const { handlers } = wired(true);
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const bridge = createBridge(
      (channel, ...args) => handlers.handle(channel, APP, args),
      (channel, listener) => void listeners.set(channel, listener),
      'win32',
    );
    expect(await bridge.updatesSupported()).toBe(true);
    expect(await bridge.updatesCheck()).toEqual({ result: 'newest' });
    expect(await bridge.updatesDownload()).toEqual({ result: 'done' });
    const seen: UpdateProgress[] = [];
    bridge.onUpdateProgress((p) => seen.push(p));
    listeners.get(EVENTS.updatesProgress)!({ percent: 10, transferred: 1, total: 10 });
    expect(seen).toEqual([{ percent: 10, transferred: 1, total: 10 }]);
  });
});

describe('quit and install, through the window’s close guard', () => {
  it('does not ask the page its close question a second time once the page has asked and said yes', () => {
    const asked: string[] = [];
    const destroyed: string[] = [];
    const guard = new CloseGuard(
      () => asked.push('ask'),
      () => destroyed.push('destroy'),
    );
    guard.hold();
    const event = { preventDefault: () => asked.push('prevented') };
    guard.allowClose();
    guard.onClose(event); // the app is quitting for the update
    expect(asked).toEqual([]);
    expect(destroyed).toEqual([]); // the window closes as Electron lets the event through
  });

  it('still asks for an ordinary close', () => {
    const asked: string[] = [];
    const guard = new CloseGuard(
      () => asked.push('ask'),
      () => {},
    );
    guard.hold();
    guard.onClose({ preventDefault: () => asked.push('prevented') });
    expect(asked).toEqual(['prevented', 'ask']);
  });
});
