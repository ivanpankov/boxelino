import { describe, expect, it } from 'vitest';
import { WebTextureStore } from '../src/io/platform/WebTextureStore';

/** The parts of `WebTextureStore` that need no browser: what it does when site data is not there. */
describe('WebTextureStore without storage', () => {
  const blocked: [string, () => IDBFactory | undefined][] = [
    ['no IndexedDB at all', () => undefined],
    [
      'IndexedDB that throws when used (blocked site data)',
      () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    ],
    [
      'an open that fails',
      () =>
        ({
          open: () => {
            throw new Error('denied');
          },
        }) as unknown as IDBFactory,
    ],
  ];

  for (const [name, factory] of blocked) {
    it(`gives an empty list and rejects writes and removals with ${name}`, async () => {
      const store = new WebTextureStore(factory);
      expect(await store.list()).toEqual([]);
      await expect(store.write('a', 'text')).rejects.toThrow();
      await expect(store.remove('a')).rejects.toThrow();
      expect(await store.list()).toEqual([]);
    });
  }

  it('refuses an id that is not safe, before touching storage', async () => {
    let opened = false;
    const store = new WebTextureStore(() => {
      opened = true;
      return undefined;
    });
    await expect(store.write('../x', 'text')).rejects.toThrow(/Not a texture id/);
    await expect(store.remove('a b')).rejects.toThrow(/Not a texture id/);
    expect(opened).toBe(false);
  });

  it('tries to open again after a failure, so storage that comes back is used', async () => {
    let calls = 0;
    const store = new WebTextureStore(() => {
      calls++;
      return undefined;
    });
    await store.list();
    await store.list();
    expect(calls).toBe(2);
  });
});
