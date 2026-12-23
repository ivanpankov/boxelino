import { describe, expect, it } from 'vitest';
import { MESSAGES, type ProgressView, type UpdateView, Updates } from '../src/app/Updates';
import { UpdateSettings } from '../src/app/UpdateSettings';
import type { CheckResult, DownloadResult, UpdateProgress, UpdateService } from '../src/io/platform/updates';

/**
 * What the person is asked and told while updating, with a scripted bridge and scripted dialogs:
 * every step is a line in `log`, in the order it happened.
 */

class FakeService implements UpdateService {
  log: string[];
  isSupported = true;
  check_: CheckResult | Error = { result: 'newest' };
  /** Each download's end, in order (the last one repeats). */
  downloads: (DownloadResult | Error)[] = [{ result: 'done' }];
  quitFails = false;
  private progressHandler: (p: UpdateProgress) => void = () => {};
  /** Called while a download runs, to let a test cancel or send progress. */
  duringDownload: () => void = () => {};

  constructor(log: string[]) {
    this.log = log;
  }

  async supported() {
    this.log.push('supported');
    return this.isSupported;
  }
  async check() {
    this.log.push('check');
    if (this.check_ instanceof Error) throw this.check_;
    return this.check_;
  }
  async download() {
    this.log.push('download');
    this.duringDownload();
    const next = this.downloads.length > 1 ? this.downloads.shift()! : this.downloads[0]!;
    if (next instanceof Error) throw next;
    return next;
  }
  async cancel() {
    this.log.push('cancel');
  }
  async installOnQuit() {
    this.log.push('installOnQuit');
  }
  async quitAndInstall() {
    this.log.push('quitAndInstall');
    if (this.quitFails) throw new Error('no');
  }
  onProgress(handler: (p: UpdateProgress) => void) {
    this.progressHandler = handler;
  }
  emit(p: UpdateProgress) {
    this.progressHandler(p);
  }
}

function world(opts: { checkAtStart?: boolean; dirty?: 'save' | 'discard' | 'cancel' | null } = {}) {
  const log: string[] = [];
  const service = new FakeService(log);
  const answers = { offer: true, restart: true, retry: true };
  const shown: {
    version: string;
    cancel: () => void;
    updates: UpdateProgress[];
    shownAgain: number;
    closed: boolean;
  }[] = [];
  const view: UpdateView = {
    tell: async (m) => void log.push(`tell: ${m}`),
    offer: async (v, installed) => {
      log.push(`offer ${v} (have ${installed})`);
      return answers.offer;
    },
    showProgress: (version, cancel): ProgressView => {
      log.push(`progress ${version}`);
      const entry = { version, cancel, updates: [] as UpdateProgress[], shownAgain: 0, closed: false };
      shown.push(entry);
      return {
        update: (p) => void entry.updates.push(p),
        show: () => void entry.shownAgain++,
        close: () => void (entry.closed = true),
      };
    },
    askRestart: async (v) => {
      log.push(`restart? ${v}`);
      return answers.restart;
    },
    askRetry: async (m) => {
      log.push(`retry? ${m}`);
      return answers.retry;
    },
  };
  const prefs = new Map<string, string>();
  if (opts.checkAtStart) prefs.set('boxelino.updates', '{"checkAtStart":true}');
  const settings = new UpdateSettings({ get: (k) => prefs.get(k) ?? null, set: (k, v) => void prefs.set(k, v) });
  const updates = new Updates({
    service,
    view,
    settings,
    installed: '1.2.0',
    mayClose: async () => {
      log.push('close question');
      return opts.dirty !== 'cancel';
    },
  });
  return { log, service, view, answers, shown, updates, settings };
}

describe('Check on request', () => {
  it('says the installed version is the newest', async () => {
    const w = world();
    await w.updates.checkNow();
    expect(w.log).toEqual(['check', `tell: ${MESSAGES.newest('1.2.0')}`]);
    expect(MESSAGES.newest('1.2.0')).toBe('Boxelino 1.2.0 is the newest version.');
  });

  it('offers a newer version, naming both, and downloads nothing on Not now', async () => {
    const w = world();
    w.service.check_ = { result: 'available', version: '1.3.0' };
    w.answers.offer = false;
    await w.updates.checkNow();
    expect(w.log).toEqual(['check', 'offer 1.3.0 (have 1.2.0)']);
  });

  it('says the check could not be made, offline or on any error, and changes nothing else', async () => {
    const w = world();
    w.service.check_ = { result: 'failed' };
    await w.updates.checkNow();
    w.service.check_ = new Error('bridge down');
    await w.updates.checkNow();
    expect(w.log).toEqual(['check', `tell: ${MESSAGES.checkFailed}`, 'check', `tell: ${MESSAGES.checkFailed}`]);
  });

  it('works whether or not the start-up option is on', async () => {
    for (const checkAtStart of [false, true]) {
      const w = world({ checkAtStart });
      await w.updates.checkNow();
      expect(w.log).toContain('check');
    }
  });

  it('runs one check at a time', async () => {
    const w = world();
    await Promise.all([w.updates.checkNow(), w.updates.checkNow()]);
    expect(w.log.filter((l) => l === 'check')).toHaveLength(1);
  });
});

describe('Download only after a yes', () => {
  it('downloads after Download, with a progress view that gets the shell’s progress, then asks about restarting', async () => {
    const w = world();
    w.service.check_ = { result: 'available', version: '1.3.0' };
    w.service.duringDownload = () => w.service.emit({ percent: 40, transferred: 4, total: 10 });
    await w.updates.checkNow();
    expect(w.log).toEqual([
      'check',
      'offer 1.3.0 (have 1.2.0)',
      'progress 1.3.0',
      'download',
      'restart? 1.3.0',
      'close question',
      'quitAndInstall',
    ]);
    expect(w.shown[0]!.updates).toEqual([{ percent: 40, transferred: 4, total: 10 }]);
    expect(w.shown[0]!.closed).toBe(true);
  });

  it('cancels from the progress view, stops without a message, and offers the update again at the next check', async () => {
    const w = world();
    w.service.check_ = { result: 'available', version: '1.3.0' };
    w.service.duringDownload = () => w.shown[0]!.cancel();
    w.service.downloads = [{ result: 'cancelled' }];
    await w.updates.checkNow();
    expect(w.log).toEqual(['check', 'offer 1.3.0 (have 1.2.0)', 'progress 1.3.0', 'download', 'cancel']);
    w.log.length = 0;
    await w.updates.checkNow();
    expect(w.log.slice(0, 2)).toEqual(['check', 'offer 1.3.0 (have 1.2.0)']);
  });

  it('shows the running download again for a second Check for Updates…, and asks the shell nothing', async () => {
    const w = world();
    w.service.check_ = { result: 'available', version: '1.3.0' };
    w.service.duringDownload = () => void w.updates.checkNow();
    await w.updates.checkNow();
    expect(w.shown[0]!.shownAgain).toBe(1);
    expect(w.log.filter((l) => l === 'check')).toHaveLength(1);
  });
});

describe('Only a verified download is installed', () => {
  it('says the update could not be installed after a checksum mismatch, and offers a retry that downloads again', async () => {
    const w = world();
    w.service.check_ = { result: 'available', version: '1.3.0' };
    w.service.downloads = [{ result: 'checksum' }, { result: 'done' }];
    await w.updates.checkNow();
    expect(w.log).toContain(`retry? ${MESSAGES.checksum}`);
    expect(w.log.filter((l) => l === 'download')).toHaveLength(2);
    expect(MESSAGES.checksum).toContain('could not be installed');
    expect(w.shown).toHaveLength(2);
    expect(w.shown.every((s) => s.closed)).toBe(true);
  });

  it('says the download failed on a dropped connection, and stops when the person does not retry', async () => {
    const w = world();
    w.service.check_ = { result: 'available', version: '1.3.0' };
    w.service.downloads = [{ result: 'failed' }];
    w.answers.retry = false;
    await w.updates.checkNow();
    expect(w.log).toEqual([
      'check',
      'offer 1.3.0 (have 1.2.0)',
      'progress 1.3.0',
      'download',
      `retry? ${MESSAGES.downloadFailed}`,
    ]);
    expect(w.log).not.toContain('restart? 1.3.0');
  });

  it('treats a download call that throws as a failed download', async () => {
    const w = world();
    w.service.check_ = { result: 'available', version: '1.3.0' };
    w.service.downloads = [new Error('bridge down')];
    w.answers.retry = false;
    await w.updates.checkNow();
    expect(w.log).toContain(`retry? ${MESSAGES.downloadFailed}`);
  });
});

describe('Install with a restart that keeps work', () => {
  const found = (w: ReturnType<typeof world>) => void (w.service.check_ = { result: 'available', version: '1.3.0' });

  it('asks the close question before restarting, and restarts after it', async () => {
    const w = world();
    found(w);
    await w.updates.checkNow();
    const tail = w.log.slice(w.log.indexOf('restart? 1.3.0'));
    expect(tail).toEqual(['restart? 1.3.0', 'close question', 'quitAndInstall']);
  });

  it('keeps the app open at a cancel at the close question, and installs on the next quit', async () => {
    const w = world({ dirty: 'cancel' });
    found(w);
    await w.updates.checkNow();
    const tail = w.log.slice(w.log.indexOf('restart? 1.3.0'));
    expect(tail).toEqual(['restart? 1.3.0', 'close question', 'installOnQuit']);
    expect(w.log).not.toContain('quitAndInstall');
  });

  it('asks no close question for Later, and installs on the next quit', async () => {
    const w = world();
    found(w);
    w.answers.restart = false;
    await w.updates.checkNow();
    const tail = w.log.slice(w.log.indexOf('restart? 1.3.0'));
    expect(tail).toEqual(['restart? 1.3.0', 'installOnQuit']);
  });

  it('says so when the restart fails, and leaves the update to install on quit', async () => {
    const w = world();
    found(w);
    w.service.quitFails = true;
    await w.updates.checkNow();
    expect(w.log.at(-1)).toBe(`tell: ${MESSAGES.restartFailed}`);
  });

  it('goes straight to the restart question when the shell already holds a downloaded update', async () => {
    const w = world();
    w.service.check_ = { result: 'state', state: 'downloaded', version: '1.3.0' };
    await w.updates.checkNow();
    expect(w.log).toEqual(['check', 'restart? 1.3.0', 'close question', 'quitAndInstall']);
  });

  it('says a download is already running when the shell is downloading and this page did not start it', async () => {
    const w = world();
    w.service.check_ = { result: 'state', state: 'downloading', version: '1.3.0' };
    await w.updates.checkNow();
    expect(w.log).toEqual(['check', `tell: ${MESSAGES.downloading}`]);
  });
});

describe('Start-up check, off by default', () => {
  it('contacts nothing when the option is off, however often it is asked', async () => {
    const w = world();
    await w.updates.checkAtStart();
    await w.updates.checkAtStart();
    expect(w.log).toEqual([]);
  });

  it('checks once, and offers a newer version', async () => {
    const w = world({ checkAtStart: true });
    w.service.check_ = { result: 'available', version: '1.3.0' };
    w.answers.offer = false;
    await w.updates.checkAtStart();
    await w.updates.checkAtStart(); // not again in the same start
    expect(w.log).toEqual(['supported', 'check', 'offer 1.3.0 (have 1.2.0)']);
  });

  it.each([
    ['the newest version', { result: 'newest' } as CheckResult],
    ['a failed check', { result: 'failed' } as CheckResult],
    ['an error', new Error('offline')],
  ])('says nothing for %s', async (_name, outcome) => {
    const w = world({ checkAtStart: true });
    w.service.check_ = outcome;
    await w.updates.checkAtStart();
    expect(w.log).toEqual(['supported', 'check']);
  });

  it('does nothing where the install cannot update itself', async () => {
    const w = world({ checkAtStart: true });
    w.service.isSupported = false;
    await w.updates.checkAtStart();
    expect(w.log).toEqual(['supported']);
  });

  it('asks whether updates are supported once, and a failing question counts as no', async () => {
    const w = world();
    expect(await w.updates.supported()).toBe(true);
    expect(await w.updates.supported()).toBe(true);
    expect(w.log).toEqual(['supported']);
    const broken = world();
    broken.service.supported = async () => {
      throw new Error('refused');
    };
    expect(await broken.updates.supported()).toBe(false);
  });
});
