import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Allowlist } from '../electron/allowlist';

/** The desktop shell's path allowlist on a real temporary folder. */
describe('desktop path allowlist', () => {
  let root: string;
  let appData: string;
  let grants: string;
  let home: string;
  const load = () => Allowlist.load(appData, grants, { caseInsensitive: false });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'boxelino-allow-'));
    appData = join(root, 'userData', 'app-data');
    grants = join(root, 'userData', 'allowed-paths.json');
    home = join(root, 'home');
    mkdirSync(appData, { recursive: true });
    mkdirSync(home);
    writeFileSync(join(home, 'house.boxe'), '{}');
    writeFileSync(join(home, 'secret.txt'), 'no');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('allows the app data folder and everything under it, existing or not', async () => {
    const list = await load();
    expect(await list.check(join(appData, 'recent.json'))).toBe(join(appData, 'recent.json'));
    expect(await list.check(join(appData, 'autosave', 'a.json'))).toBe(join(appData, 'autosave', 'a.json'));
    expect(await list.check(appData, { inAppData: true })).toBe(appData);
    expect(list.folder).toBe(appData);
  });

  it('refuses a path nobody allowed, and relative paths', async () => {
    const list = await load();
    await expect(list.check(join(home, 'secret.txt'))).rejects.toThrow('Not allowed');
    await expect(list.check(join(root, 'userData', 'Local Storage', 'x'))).rejects.toThrow('Not allowed');
    await expect(list.check('house.boxe')).rejects.toThrow('Not an absolute path');
  });

  it('allows a granted file, and only that file', async () => {
    const list = await load();
    const house = join(home, 'house.boxe');
    await list.grant(house);
    expect(await list.check(house)).toBe(house);
    await expect(list.check(join(home, 'secret.txt'))).rejects.toThrow('Not allowed');
    await expect(list.check(join(house, 'inside'))).rejects.toThrow('Not allowed'); // grants are files
    await expect(list.check(home)).rejects.toThrow('Not allowed');
  });

  it('allows a picked file that does not exist yet (Save As)', async () => {
    const list = await load();
    const fresh = join(home, 'new.boxe');
    await list.grant(fresh);
    expect(await list.check(fresh)).toBe(fresh);
  });

  it('does not let .. leave the app data folder', async () => {
    const list = await load();
    await expect(list.check(join(appData, '..', 'allowed-paths.json'))).rejects.toThrow('Not allowed');
    await expect(list.check(join(appData, '..', '..', 'home', 'secret.txt'))).rejects.toThrow('Not allowed');
  });

  it('does not let a symbolic link in the app data folder lead out of it', async (context) => {
    try {
      symlinkSync(home, join(appData, 'escape'));
    } catch (error) {
      // Windows lets only an administrator, or a user in developer mode, make symbolic links.
      if ((error as NodeJS.ErrnoException).code === 'EPERM') context.skip('this account may not make symbolic links');
      throw error;
    }
    symlinkSync(join(home, 'secret.txt'), join(appData, 'secret-link'));
    const list = await load();
    await expect(list.check(join(appData, 'escape', 'secret.txt'))).rejects.toThrow('Not allowed');
    await expect(list.check(join(appData, 'secret-link'))).rejects.toThrow('Not allowed');
  });

  it('limits listing and making folders to the app data folder, even for granted paths', async () => {
    const list = await load();
    await list.grant(join(home, 'house.boxe'));
    await expect(list.check(join(home, 'house.boxe'), { inAppData: true })).rejects.toThrow('Not allowed');
    expect(await list.check(join(appData, 'autosave'), { inAppData: true })).toBe(join(appData, 'autosave'));
  });

  it("keeps grants after a restart, outside the page's folder", async () => {
    await (await load()).grant(join(home, 'house.boxe'));
    const again = await load();
    expect(await again.check(join(home, 'house.boxe'))).toBe(join(home, 'house.boxe'));
    await expect(again.check(join(home, 'secret.txt'))).rejects.toThrow('Not allowed');
    // The grants file itself is out of the page's reach.
    await expect(again.check(grants)).rejects.toThrow('Not allowed');
  });

  it('starts empty from a damaged grants file, and ignores entries that are not absolute paths', async () => {
    writeFileSync(grants, '{oops');
    await expect((await load()).check(join(home, 'house.boxe'))).rejects.toThrow('Not allowed');
    writeFileSync(grants, JSON.stringify(['relative.txt', 7, join(home, 'house.boxe')]));
    const list = await load();
    expect(await list.check(join(home, 'house.boxe'))).toBe(join(home, 'house.boxe'));
  });

  it('refuses a grants file inside the app data folder', async () => {
    await expect(Allowlist.load(appData, join(appData, 'grants.json'))).rejects.toThrow('outside the app data folder');
  });

  it('compares case-insensitively where the file system does (Windows, macOS)', async () => {
    const list = await Allowlist.load(appData, grants, { caseInsensitive: true });
    await list.grant(join(home, 'house.boxe'));
    expect(await list.check(join(home, 'HOUSE.boxe'))).toBeTruthy();
  });
});
