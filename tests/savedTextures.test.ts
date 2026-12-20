import { describe, expect, it } from 'vitest';
import { type NameClash, SavedTextures } from '../src/app/SavedTextures';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';
import type { SavedMaterial } from '../src/io/savedTextureFormat';

const picture = (name: string, width = 1000): SavedMaterial => ({
  name,
  color: '#ffffff',
  opacity: 1,
  texture: { image: 'data:image/jpeg;base64,AAAA', width, height: 500, average: '#aa5533' },
});

const setup = () => {
  const platform = new MemoryPlatform();
  let clock = 100;
  let next = 1;
  const make = () => new SavedTextures(platform.savedTextures, { now: () => clock++, newId: () => `t${next++}` });
  const textures = make();
  const asked: string[] = [];
  const answer = (choice: NameClash) => async (name: string) => {
    asked.push(name);
    return choice;
  };
  const never = async (name: string): Promise<NameClash> => {
    throw new Error(`should not ask about ${name}`);
  };
  return { platform, textures, make, asked, answer, never };
};

const names = (textures: SavedTextures) => textures.list().map((e) => e.material.name);

describe('SavedTextures: saving', () => {
  it('keeps a copy in storage, lists it, and tells the listeners', async () => {
    const { platform, textures, make, never } = setup();
    let changes = 0;
    textures.onChange(() => changes++);
    const result = await textures.save(picture('cladding', 2400), never);
    expect(result.status).toBe('saved');
    expect(textures.list()).toHaveLength(1);
    expect(textures.list()[0]).toMatchObject({ id: 't1', savedAt: 100, material: picture('cladding', 2400) });
    expect([...platform.textures.keys()]).toEqual(['t1']);
    expect(changes).toBe(1);
    // A second instance over the same storage (another tab, or the next session) reads it back as saved.
    const other = make();
    expect(other.list()).toEqual([]); // not read yet
    await other.load();
    expect(other.list()).toEqual(textures.list());
  });

  it('lists them in the order they were first saved', async () => {
    const { textures, never } = setup();
    for (const name of ['c', 'a', 'b']) await textures.save(picture(name), never);
    expect(names(textures)).toEqual(['c', 'a', 'b']);
  });

  it('adds nothing, and does not ask, when the same texture is there under the same name', async () => {
    const { platform, textures, never } = setup();
    await textures.save(picture('cladding'), never);
    const result = await textures.save(picture('cladding'), never);
    expect(result).toMatchObject({ status: 'already', entry: { id: 't1' } });
    expect(platform.textures.size).toBe(1);
  });

  it('does not take another name for the same texture as already there', async () => {
    const { textures, never } = setup();
    await textures.save(picture('cladding'), never);
    expect((await textures.save(picture('facade'), never)).status).toBe('saved');
    expect(names(textures)).toEqual(['cladding', 'facade']);
  });

  it('asks when another texture has the name, and Replace puts the new one in its place', async () => {
    const { platform, textures, never, answer, asked } = setup();
    await textures.save(picture('bricks', 1000), never);
    await textures.save(picture('stone'), never);
    const before = textures.list()[0]!;
    const result = await textures.save(picture('bricks', 2000), answer('replace'));
    expect(asked).toEqual(['bricks']);
    expect(result.status).toBe('replaced');
    expect(names(textures)).toEqual(['bricks', 'stone']); // the same place in the order
    const after = textures.list()[0]!;
    expect(after.id).toBe(before.id);
    expect(after.savedAt).toBe(before.savedAt);
    expect(after.material.texture).toMatchObject({ width: 2000 });
    expect(platform.textures.size).toBe(2);
    expect(platform.textures.get(before.id)).toContain('2000');
  });

  it('Keep both saves under the lowest free number and leaves the other as it is', async () => {
    const { textures, never, answer } = setup();
    await textures.save(picture('bricks', 1000), never);
    const result = await textures.save(picture('bricks', 2000), answer('keep'));
    expect(result).toMatchObject({ status: 'saved', entry: { material: { name: 'bricks 2' } } });
    await textures.save(picture('bricks', 3000), answer('keep'));
    expect(names(textures)).toEqual(['bricks', 'bricks 2', 'bricks 3']);
    expect(textures.list()[0]!.material.texture).toMatchObject({ width: 1000 });
  });

  it('Cancel saves nothing', async () => {
    const { platform, textures, never, answer } = setup();
    await textures.save(picture('bricks', 1000), never);
    let changes = 0;
    textures.onChange(() => changes++);
    expect((await textures.save(picture('bricks', 2000), answer('cancel'))).status).toBe('cancelled');
    expect(textures.list()).toHaveLength(1);
    expect(platform.textures.size).toBe(1);
    expect(changes).toBe(0);
  });

  it('sees a name saved meanwhile by another instance, and asks instead of adding a second', async () => {
    const { platform, textures, make, never, answer, asked } = setup();
    expect(textures.list()).toEqual([]); // read when the library was opened: empty
    const other = make(); // another tab over the same storage
    await other.save(picture('bricks', 1000), never);
    const result = await textures.save(picture('bricks', 2000), answer('keep'));
    expect(asked).toEqual(['bricks']);
    expect(result.status).toBe('saved');
    expect(names(textures).sort()).toEqual(['bricks', 'bricks 2']);
    expect(platform.textures.size).toBe(2);
  });

  it('two quick saves of one texture add it once', async () => {
    const { platform, textures, never } = setup();
    const [first, second] = await Promise.all([
      textures.save(picture('cladding'), never),
      textures.save(picture('cladding'), never),
    ]);
    expect([first.status, second.status]).toEqual(['saved', 'already']);
    expect(platform.textures.size).toBe(1);
  });

  it('rejects, leaving the list and storage as they were, when storage refuses', async () => {
    const { platform, textures, never, answer } = setup();
    await textures.save(picture('bricks', 1000), never);
    const stored = [...platform.textures];
    let changes = 0;
    textures.onChange(() => changes++);

    platform.willFailTexture('write');
    await expect(textures.save(picture('stone'), never)).rejects.toThrow(/could not be saved/);
    platform.willFailTexture('write');
    await expect(textures.save(picture('bricks', 2000), answer('replace'))).rejects.toThrow();
    expect(names(textures)).toEqual(['bricks']);
    expect(textures.list()[0]!.material.texture).toMatchObject({ width: 1000 });
    expect([...platform.textures]).toEqual(stored);
    expect(changes).toBe(0);
    // And the next try works: the failure was only once.
    expect((await textures.save(picture('stone'), never)).status).toBe('saved');
  });

  it('refuses a material that could not be read back, before writing anything', async () => {
    const { platform, textures, never } = setup();
    await expect(textures.save({ ...picture('bad'), opacity: 0 }, never)).rejects.toThrow(/cannot be kept/);
    await expect(
      textures.save({ ...picture('bad'), texture: { image: 'https://example.com/a.jpg', width: 1, height: 1 } }, never),
    ).rejects.toThrow(/cannot be kept/);
    expect(platform.textures.size).toBe(0);
  });
});

describe('SavedTextures: reading', () => {
  it('leaves out what cannot be read, and leaves it in storage', async () => {
    const { platform, textures, never } = setup();
    await textures.save(picture('good'), never);
    platform.textures.set('damaged', '{"format":');
    platform.textures.set('newer', JSON.stringify({ format: 'boxelino-texture', version: 9, savedAt: 1, material: {} }));
    await textures.load();
    expect(names(textures)).toEqual(['good']);
    await textures.save(picture('another'), never);
    await textures.remove(['t1']);
    expect([...platform.textures.keys()].sort()).toEqual(['damaged', 'newer', 't2'].sort());
  });

  it('tells the listeners only when a read finds a change', async () => {
    const { textures, make, never } = setup();
    let changes = 0;
    textures.onChange(() => changes++);
    await textures.load();
    expect(changes).toBe(0);
    await make().save(picture('from another tab'), never);
    await textures.load();
    expect(changes).toBe(1);
    await textures.load();
    expect(changes).toBe(1);
    expect(names(textures)).toEqual(['from another tab']);
  });

  it('follows storage when a texture was removed by another instance', async () => {
    const { textures, make, never } = setup();
    await textures.save(picture('a'), never);
    const other = make();
    await other.load();
    await other.remove(other.list().map((e) => e.id));
    await textures.load();
    expect(textures.list()).toEqual([]);
  });

  it('stops telling a listener that unsubscribed', async () => {
    const { textures, never } = setup();
    let changes = 0;
    const stop = textures.onChange(() => changes++);
    await textures.save(picture('a'), never);
    stop();
    await textures.save(picture('b'), never);
    expect(changes).toBe(1);
  });
});

describe('SavedTextures: removing', () => {
  it('removes the ones given from storage and the list, and tells the listeners once', async () => {
    const { platform, textures, never } = setup();
    for (const name of ['a', 'b', 'c']) await textures.save(picture(name), never);
    let changes = 0;
    textures.onChange(() => changes++);
    const ids = textures.list().map((e) => e.id);
    const result = await textures.remove([ids[0]!, ids[2]!]);
    expect(result).toEqual({ removed: [ids[0], ids[2]], failed: [] });
    expect(names(textures)).toEqual(['b']);
    expect([...platform.textures.keys()]).toEqual([ids[1]]);
    expect(changes).toBe(1);
  });

  it('reports one that cannot be removed, keeps it, and removes the others', async () => {
    const { platform, textures, never } = setup();
    for (const name of ['a', 'b']) await textures.save(picture(name), never);
    const [a, b] = textures.list().map((e) => e.id);
    platform.willFailTexture('remove'); // the first removal fails, the second goes through
    const result = await textures.remove([a!, b!]);
    expect(result).toEqual({ removed: [b], failed: [a] });
    expect(names(textures)).toEqual(['a']);
    expect([...platform.textures.keys()]).toEqual([a]);
  });

  it('changes nothing, and tells nobody, when every removal fails', async () => {
    const { platform, textures, never } = setup();
    await textures.save(picture('a'), never);
    let changes = 0;
    textures.onChange(() => changes++);
    platform.willFailTexture('remove');
    expect(await textures.remove(['t1'])).toEqual({ removed: [], failed: ['t1'] });
    expect(names(textures)).toEqual(['a']);
    expect(changes).toBe(0);
  });

  it('does not mind an id that is already gone', async () => {
    const { textures } = setup();
    expect(await textures.remove(['gone'])).toEqual({ removed: ['gone'], failed: [] });
  });
});
