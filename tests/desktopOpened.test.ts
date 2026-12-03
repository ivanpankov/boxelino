import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { OpenedFiles, filesFromArgv } from '../electron/opened';

/** Files the operating system hands the desktop app. */
describe('files from the command line', () => {
  it('drops the executable and flags in a packaged app, and makes relative paths absolute', () => {
    expect(
      filesFromArgv(
        ['/opt/Boxelino/boxelino', '--no-sandbox', 'house.boxe', '/tmp/b.boxe', ''],
        '/home/me',
        true,
        path.posix,
      ),
    ).toEqual(['/home/me/house.boxe', '/tmp/b.boxe']);
  });

  it('also drops the app path when unpackaged, wherever the switches put it', () => {
    const argv = [
      '/x/electron',
      '--ignore-gpu-blocklist',
      '--use-gl=angle',
      '/repo',
      '--remote-debugging-port=9333',
      'a.boxe',
    ];
    expect(filesFromArgv(argv, '/home/me', false, path.posix)).toEqual(['/home/me/a.boxe']);
    expect(filesFromArgv(['/x/electron', '/repo'], '/home/me', false, path.posix)).toEqual([]);
  });

  it('takes file:// URIs from Linux file managers as paths, and drops other URLs', () => {
    const argv = [
      '/opt/Boxelino/boxelino',
      'file:///home/me/My%20House.boxe',
      'https://example.com/a.boxe',
      'file://host/x',
    ];
    expect(filesFromArgv(argv, '/home/me', true, path.posix)).toEqual(['/home/me/My House.boxe']);
  });

  it('reads a second launch on Windows, with the switches Chromium adds', () => {
    const argv = [
      'C:\\Program Files\\Boxelino\\Boxelino.exe',
      '--allow-file-access-from-files',
      'D:\\models\\house.boxe',
    ];
    expect(filesFromArgv(argv, 'C:\\Users\\me', true, path.win32)).toEqual(['D:\\models\\house.boxe']);
  });
});

describe('the queue of opened files', () => {
  function queue(files: string[]) {
    const log: string[] = [];
    const q = new OpenedFiles(
      async (p) => void log.push(`grant ${p}`),
      () => log.push('notify'),
      async (p) => files.includes(p),
    );
    return { q, log };
  }

  it('grants each file before queuing it, tells the page once, and is taken once', async () => {
    const { q, log } = queue(['/a', '/b']);
    await q.add(['/a', '/b']);
    expect(log).toEqual(['grant /a', 'grant /b', 'notify']);
    expect(q.take()).toEqual(['/a', '/b']);
    expect(q.take()).toEqual([]);
  });

  it('neither grants nor queues a folder or a missing path, and stays quiet when nothing was added', async () => {
    const { q, log } = queue(['/a']);
    await q.add(['/repo', '/a', '/gone']);
    await q.add(['/repo']);
    await q.add([]);
    expect(log).toEqual(['grant /a', 'notify']);
    expect(q.take()).toEqual(['/a']);
  });

  it('keeps the order of files handed over in quick succession', async () => {
    const { q } = queue(['/1', '/2', '/3']);
    void q.add(['/1']);
    void q.add(['/2']);
    await q.add(['/3']);
    expect(q.take()).toEqual(['/1', '/2', '/3']);
  });
});
