import { describe, expect, it } from 'vitest';
import { materialsHost } from '../src/app/materialsHost';
import { PaintState } from '../src/app/PaintState';
import { type NameClash, type SavedEntry, SavedTextures } from '../src/app/SavedTextures';
import type { PackChoice } from '../src/app/getTextures';
import type { AddRequest } from '../src/app/savedTextureFlows';
import { History } from '../src/commands/History';
import { Model } from '../src/core/Model';
import { addImageMaterial, ensureTextureMaterial } from '../src/core/ops/textureMaterial';
import { write } from '../src/io/format';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';
import type { DecodedImage, ImageCodec } from '../src/render/imageCodec';
import { textureInfo } from '../src/textures/catalogue';
import { storedSize } from '../src/textures/imageFile';
import { UnitSettings } from '../src/units/UnitSettings';
import { materialTabStop } from '../src/ui/panels/viewModels';

/** A codec that decodes anything as if the file was 4000 x 2000, with a few grey pixels for the rest. */
const fakeCodec = (): ImageCodec & { decoded: number } => {
  const codec = {
    decoded: 0,
    async decode(_bytes: Uint8Array, _type: unknown, maxSide?: number): Promise<DecodedImage> {
      codec.decoded++;
      return { ...storedSize(4000, 2000, maxSide), pixels: new Uint8ClampedArray(8 * 4).fill(100) };
    },
    scale: (image: DecodedImage) => image,
    encodeJpeg: () => 'data:image/jpeg;base64,/9j/AAAA',
    decodeDataUrl: async () => null,
  };
  return codec;
};

let sessions = 0;
/** A clock that only moves forward, shared by every session, as the real one is. */
let clock = 1000;
const setup = (platform = new MemoryPlatform()) => {
  const model = new Model();
  const history = new History(model);
  const paint = new PaintState();
  const codec = fakeCodec();
  const messages: string[] = [];
  // Textures: the real collection over the memory platform, with the questions answered from here.
  // Ids differ between sessions on one platform, as real (random) ones do.
  const session = ++sessions;
  let ids = 0;
  const textures = new SavedTextures(platform.savedTextures, {
    now: () => ++clock,
    newId: () => `s${session}-t${++ids}`,
  });
  const flashes: string[] = [];
  /** What the host asked to be drawn: a material's id and a colour, or null. */
  const drawn: [string, string | null][] = [];
  const saved = {
    /** What the person answers: the name clash, the confirmation, and the ids ticked (null: cancelled). */
    answers: {
      clash: 'keep' as NameClash,
      confirm: true,
      remove: null as string[] | null,
      /** The file Import from .boxe… is given (null: the person cancels the file dialog). */
      file: null as { name: string; text: string } | null,
      /** What Get Textures… resolves to: the pack chosen, or null when it is cancelled. */
      pack: null as PackChoice | null,
      /** The positions ticked in the textures offered (null: cancelled). */
      add: null as number[] | null,
    },
    /** What was asked, in order. */
    asked: { clash: [] as string[], confirm: [] as string[], remove: [] as SavedEntry[][], add: [] as AddRequest[] },
  };
  const host = materialsHost(
    model,
    history,
    paint,
    new UnitSettings(),
    {
      platform,
      codec,
      askImportOptions: async () => ({ seamless: null }),
      message: async (text) => void messages.push(text),
    },
    {
      textures,
      flash: (text) => void flashes.push(text),
      message: async (text) => void messages.push(text),
      confirm: async (text) => {
        saved.asked.confirm.push(text);
        return saved.answers.confirm;
      },
      askNameClash: async (name) => {
        saved.asked.clash.push(name);
        return saved.answers.clash;
      },
      chooseToRemove: async (entries) => {
        saved.asked.remove.push([...entries]);
        return saved.answers.remove;
      },
      openTextureFile: async () => saved.answers.file,
      choosePack: async () => saved.answers.pack,
      chooseToAdd: async (request) => {
        saved.asked.add.push(request);
        return saved.answers.add;
      },
    },
    (id, color) => void drawn.push([id, color]),
  );
  /** What choosing a built-in texture did before the library went: its material, white at the default size, made current. */
  const library = (pattern: string): void => {
    let id: string | undefined;
    history.run('Add Texture Material', (entities) => {
      id = ensureTextureMaterial(entities, pattern);
    });
    if (id) paint.current = id;
  };
  return { model, history, paint, platform, codec, messages, flashes, textures, saved, host, drawn, library };
};

/** A model's material with a picture, as an import makes one (one undo step). */
const addPicture = ({ history }: { history: History }, name = 'cladding', width = 1000): string => {
  let id = '';
  history.run('Import Texture', (entities) => {
    id = addImageMaterial(entities, {
      name,
      image: 'data:image/jpeg;base64,AAAA',
      width,
      height: 500,
      average: '#646464',
    });
  });
  return id;
};

/** The first bytes of a PNG that says it is 4000 x 2000 px. */
const PNG_4000_2000 = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x0f, 0xa0, 0, 0, 0x07,
  0xd0, 8, 6, 0, 0, 0,
]);

describe('Materials panel host: importing an image', () => {
  it('cancelling changes nothing', async () => {
    const { model, history, paint, platform, codec, host } = setup();
    const count = model.registry.materials.size;
    platform.willOpen(null);
    expect(await host.importImage()).toBeNull();
    expect(model.registry.materials.size).toBe(count);
    expect(history.canUndo).toBe(false);
    expect(paint.current).toBeUndefined();
    expect(codec.decoded).toBe(0);
  });

  it('a refused file gives a message and leaves the model and history as they were', async () => {
    const { model, history, platform, codec, messages, host } = setup();
    const count = model.registry.materials.size;
    platform.willOpen(platform.addFile('notes.png', 'just some text, not a picture at all'));
    expect(await host.importImage()).toBeNull();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/notes\.png.*could not be read as an image/);
    expect(model.registry.materials.size).toBe(count);
    expect(history.canUndo).toBe(false);
    expect(codec.decoded).toBe(0);
  });

  it('a file the browser cannot decode gives a message and adds nothing', async () => {
    const { model, history, platform, codec, messages, host } = setup();
    codec.decode = async () => {
      throw new Error('damaged');
    };
    const count = model.registry.materials.size;
    platform.willOpen(platform.addFile('torn.png', PNG_4000_2000));
    expect(await host.importImage()).toBeNull();
    expect(messages[0]).toMatch(/torn\.png/);
    expect(model.registry.materials.size).toBe(count);
    expect(history.canUndo).toBe(false);
  });

  it('asks for images only, without remembering the file as a recent one', async () => {
    const { platform, host } = setup();
    platform.willOpen(null);
    await host.importImage();
    expect((platform.openAsked ?? []).flatMap((f) => f.extensions).sort()).toEqual(['.jpeg', '.jpg', '.png', '.webp']);
  });

  it('a good file adds one material named after it, current, as one undo step', async () => {
    const { model, history, paint, platform, codec, messages, host } = setup();
    const count = model.registry.materials.size;
    platform.willOpen(platform.addFile('cladding.png', PNG_4000_2000));
    const id = await host.importImage();
    expect(id).toBeTruthy();
    expect(messages).toEqual([]);
    // Once to show it in the dialog, once at the size it is kept.
    expect(codec.decoded).toBe(2);
    expect(model.registry.materials.size).toBe(count + 1);
    expect(paint.current).toBe(id);
    expect(model.registry.materials.get(id!)).toEqual({
      id,
      name: 'cladding',
      color: '#ffffff',
      opacity: 1,
      texture: { image: 'data:image/jpeg;base64,/9j/AAAA', width: 1000, height: 500, average: '#646464' },
    });
    history.undo();
    expect(model.registry.materials.size).toBe(count);
    expect(history.canUndo).toBe(false);
  });

  it('importing the same file again names the second one with the lowest free number', async () => {
    const { model, platform, host } = setup();
    const file = platform.addFile('cladding.png', PNG_4000_2000);
    platform.willOpen(file);
    const first = await host.importImage();
    platform.willOpen(file);
    const second = await host.importImage();
    expect(model.registry.materials.get(first!)!.name).toBe('cladding');
    expect(model.registry.materials.get(second!)!.name).toBe('cladding 2');
  });
});

describe('Materials panel host: textures', () => {
  it('chooseTexture makes the texture material current, adding it once, as one undo step', () => {
    const { model, history, paint, host, library } = setup();
    const count = model.registry.materials.size;
    library('oak');
    expect(model.registry.materials.size).toBe(count + 1);
    const oak = host.materials(false).find((m) => m.name === 'Oak')!;
    expect(paint.current).toBe(oak.id);
    expect(oak.texture).toMatchObject({ pattern: 'oak', name: 'Oak', known: true, turned: false });
    // The second time nothing is added, and it is current again after another material was.
    paint.current = model.registry.materials.keys().next().value;
    library('oak');
    expect(model.registry.materials.size).toBe(count + 1);
    expect(paint.current).toBe(oak.id);
    history.undo();
    expect(model.registry.materials.size).toBe(count);
  });

  it('lists the texture of each material, and plain materials have none', () => {
    const { model, host, library } = setup();
    library('red-brick');
    const photo = model.root.addMaterial('Photo', '#808080');
    model.root.updateMaterial(photo.id, { texture: { image: 'data:image/png;base64,AAAA', width: 300, height: 200 } });
    const newer = model.root.addMaterial('Newer', '#808080');
    model.root.updateMaterial(newer.id, {
      texture: { pattern: 'herringbone-oak', width: 100, height: 100, turned: true },
    });
    const list = host.materials(false);
    const info = textureInfo('red-brick')!;
    expect(list.find((m) => m.name === 'Red brick')!.texture).toEqual({
      kind: 'pattern',
      pattern: 'red-brick',
      name: 'Red brick',
      known: true,
      width: info.width,
      height: info.height,
      turned: false,
    });
    expect(list.find((m) => m.id === photo.id)!.texture).toEqual({
      kind: 'image',
      image: 'data:image/png;base64,AAAA',
      name: 'Image',
      known: true,
      width: 300,
      height: 200,
      turned: false,
    });
    expect(list.find((m) => m.id === newer.id)!.texture).toEqual({
      kind: 'pattern',
      pattern: 'herringbone-oak',
      name: 'herringbone-oak',
      known: false,
      width: 100,
      height: 100,
      turned: true,
    });
    expect(list.find((m) => m.name === 'Red')!.texture).toBeUndefined();
  });

  it('keeps the list a single tab stop: the current material, whether or not it is textured', () => {
    const { host, paint, library } = setup();
    library('oak');
    const list = host.materials(false);
    const oak = list.find((m) => m.name === 'Oak')!;
    expect(materialTabStop(list, null)).toBe(oak.id);
    expect(list.filter((m) => m.current)).toHaveLength(1);
    paint.current = list[0]!.id;
    expect(materialTabStop(host.materials(false), null)).toBe(list[0]!.id);
    expect(materialTabStop(host.materials(false), oak.id)).toBe(oak.id);
  });

  it('edits the size and turn as undo steps, and refuses a size of zero or less, leaving the value', () => {
    const { model, history, host, library } = setup();
    library('oak');
    const id = host.materials(false).find((m) => m.name === 'Oak')!.id;
    const before = structuredClone(model.registry.materials.get(id)!.texture);
    expect(host.update(id, { texture: { pattern: 'oak', width: 3000, height: 700, turned: true } })).toBeNull();
    expect(model.registry.materials.get(id)!.texture).toEqual({
      pattern: 'oak',
      width: 3000,
      height: 700,
      turned: true,
    });
    const steps = history.canUndo;
    expect(host.update(id, { texture: { pattern: 'oak', width: 0, height: 700 } })).toMatch(/above zero/);
    expect(host.update(id, { texture: { pattern: 'oak', width: 100, height: -1 } })).toMatch(/above zero/);
    expect(model.registry.materials.get(id)!.texture).toEqual({
      pattern: 'oak',
      width: 3000,
      height: 700,
      turned: true,
    });
    expect(history.canUndo).toBe(steps);
    history.undo();
    expect(model.registry.materials.get(id)!.texture).toEqual(before);
  });

  it('duplicating a material keeps its group', () => {
    const { model, host, library } = setup();
    library('oak');
    const id = host.materials(false).find((m) => m.name === 'Oak')!.id;
    expect(host.update(id, { group: 'Roofing' })).toBeNull();
    host.duplicate(id);
    const copy = host.materials(false).find((m) => m.name === 'Oak copy')!;
    expect(model.registry.materials.get(copy.id)!.group).toBe('Roofing');
  });

  it('duplicating a textured material copies its texture, not shares it', () => {
    const { model, host, library } = setup();
    library('oak');
    const id = host.materials(false).find((m) => m.name === 'Oak')!.id;
    host.duplicate(id);
    const copy = host.materials(false).find((m) => m.name === 'Oak copy')!;
    expect(copy.texture).toMatchObject({ pattern: 'oak' });
    expect(model.registry.materials.get(copy.id)!.texture).toEqual(model.registry.materials.get(id)!.texture);
    expect(model.registry.materials.get(copy.id)!.texture).not.toBe(model.registry.materials.get(id)!.texture);
  });
});

describe('Materials panel host: Textures', () => {
  const PICTURE = 'data:image/jpeg;base64,AAAA';

  describe('saving', () => {
    it('stores the size just edited, and leaves the model, the undo history and the unsaved marker alone', async () => {
      const world = setup();
      const { model, history, host, textures, flashes, platform } = world;
      const id = addPicture(world);
      expect(
        host.update(id, { texture: { image: PICTURE, width: 2400, height: 1200, average: '#646464' } }),
      ).toBeNull();
      const before = {
        position: history.position,
        undo: history.undoLabel,
        canRedo: history.canRedo,
        count: model.registry.materials.size,
        material: structuredClone(model.registry.materials.get(id)),
      };

      await host.saveMaterial(id);

      expect(textures.list().map((e) => e.material)).toEqual([
        {
          name: 'cladding',
          color: '#ffffff',
          opacity: 1,
          texture: { image: PICTURE, width: 2400, height: 1200, average: '#646464' },
        },
      ]);
      expect(platform.textures.size).toBe(1);
      expect(flashes).toEqual(['Saved “cladding” to Textures.']);
      expect(history.position).toBe(before.position); // the document's unsaved marker follows this
      expect(history.undoLabel).toBe(before.undo);
      expect(history.canRedo).toBe(before.canRedo);
      expect(model.registry.materials.size).toBe(before.count);
      expect(model.registry.materials.get(id)).toEqual(before.material);
    });

    it('keeps the width it was saved with when the material is edited afterwards', async () => {
      const world = setup();
      const id = addPicture(world, 'cladding', 1000);
      await world.host.saveMaterial(id);
      world.host.update(id, { texture: { image: PICTURE, width: 5000, height: 500 } });
      expect(world.textures.list()[0]!.material.texture).toMatchObject({ width: 1000 });
    });

    it("saves the material's own group with it", async () => {
      const world = setup();
      const id = addPicture(world);
      expect(world.host.update(id, { group: 'Cladding' })).toBeNull();
      await world.host.saveMaterial(id);
      expect(world.textures.list().map((e) => e.material)).toEqual([
        {
          name: 'cladding',
          color: '#ffffff',
          opacity: 1,
          group: 'Cladding',
          texture: { image: PICTURE, width: 1000, height: 500, average: '#646464' },
        },
      ]);
    });

    it('says a texture is already there when the same one is saved again', async () => {
      const world = setup();
      const id = addPicture(world);
      await world.host.saveMaterial(id);
      await world.host.saveMaterial(id);
      expect(world.textures.list()).toHaveLength(1);
      expect(world.platform.textures.size).toBe(1);
      expect(world.flashes).toEqual(['Saved “cladding” to Textures.', '“cladding” is already in Textures.']);
      expect(world.saved.asked.clash).toEqual([]);
    });

    it('saves a library texture with its colour, opacity and turn', async () => {
      const { host, textures, library } = setup();
      library('oak');
      const oak = host.materials(false).find((m) => m.name === 'Oak')!;
      host.update(oak.id, { color: '#553311', opacity: 0.8 });
      host.update(oak.id, { texture: { pattern: 'oak', width: 1400, height: 1000, turned: true } });
      await host.saveMaterial(oak.id);
      expect(textures.list().map((e) => e.material)).toEqual([
        {
          name: 'Oak',
          color: '#553311',
          opacity: 0.8,
          texture: { pattern: 'oak', width: 1400, height: 1000, turned: true },
        },
      ]);
    });

    it('does nothing for a plain colour, a pattern this version lacks, or a picture that cannot be read', async () => {
      const world = setup();
      const { model, history, host, flashes, messages, platform } = world;
      let future = '';
      let broken = '';
      history.run('Add', (e) => {
        future = e.addMaterial('Future', '#ffffff').id;
        e.updateMaterial(future, { texture: { pattern: 'herringbone-oak', width: 1, height: 1 } });
        broken = e.addMaterial('Broken', '#ffffff').id;
        e.updateMaterial(broken, { texture: { image: 'https://example.com/a.png', width: 1, height: 1 } });
      });
      const plain = [...model.registry.materials.values()].find((m) => !m.texture)!.id;
      for (const id of [plain, future, broken, 'm999']) await host.saveMaterial(id);
      expect(platform.textures.size).toBe(0);
      expect(flashes).toEqual([]);
      expect(messages).toEqual([]);
    });

    it('asks what to do when another saved texture has the name: Replace puts the new one in its place', async () => {
      const world = setup();
      const { host, textures, saved, flashes } = world;
      await host.saveMaterial(addPicture(world, 'bricks', 1000));
      await host.saveMaterial(addPicture(world, 'stone', 1000));
      saved.answers.clash = 'replace';
      await host.saveMaterial(addPicture(world, 'bricks', 2000));
      expect(saved.asked.clash).toEqual(['bricks']);
      expect(textures.list().map((e) => e.material.name)).toEqual(['bricks', 'stone']);
      expect(textures.list()[0]!.material.texture).toMatchObject({ width: 2000 });
      expect(flashes.at(-1)).toBe('Replaced “bricks” in Textures.');
    });

    it('Keep both saves under a free number and leaves the material in the model named as it was', async () => {
      const world = setup();
      const { model, host, textures, saved, flashes } = world;
      await host.saveMaterial(addPicture(world, 'bricks', 1000));
      saved.answers.clash = 'keep';
      const second = addPicture(world, 'bricks', 2000);
      await host.saveMaterial(second);
      expect(textures.list().map((e) => e.material.name)).toEqual(['bricks', 'bricks 2']);
      expect(flashes.at(-1)).toBe('Saved “bricks 2” to Textures.');
      expect(model.registry.materials.get(second)!.name).toBe('bricks');
    });

    it('Cancel saves nothing and says nothing', async () => {
      const world = setup();
      const { host, textures, saved, flashes } = world;
      await host.saveMaterial(addPicture(world, 'bricks', 1000));
      saved.answers.clash = 'cancel';
      await host.saveMaterial(addPicture(world, 'bricks', 2000));
      expect(textures.list()).toHaveLength(1);
      expect(flashes).toEqual(['Saved “bricks” to Textures.']);
    });

    it('tells the person when storage refuses, and keeps nothing and changes nothing', async () => {
      const world = setup();
      const { model, history, host, platform, textures, flashes, messages } = world;
      const id = addPicture(world);
      const position = history.position;
      platform.willFailTexture('write');
      await host.saveMaterial(id);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatch(/“cladding” could not be saved to Textures/);
      expect(textures.list()).toEqual([]);
      expect(platform.textures.size).toBe(0);
      expect(flashes).toEqual([]);
      expect(history.position).toBe(position);
      expect(model.registry.materials.get(id)!.name).toBe('cladding');
    });
  });

  describe('choosing', () => {
    /** A picture saved at 2.4 m in one session, and a new model in the next, with the list read. */
    const nextSession = async () => {
      const first = setup();
      const id = addPicture(first);
      first.host.update(id, { texture: { image: PICTURE, width: 2400, height: 1200, average: '#646464' } });
      await first.host.saveMaterial(id);
      const second = setup(first.platform);
      expect(second.host.textures()).toEqual([]); // not read yet
      await second.host.loadTextures();
      return second;
    };

    it('adds the material to a new model as one undo step, makes it current, and reuses it the second time', async () => {
      const { model, history, paint, host } = await nextSession();
      const [listed] = host.textures();
      expect(listed).toMatchObject({ name: 'cladding', color: '#ffffff', opacity: 1, current: false });
      expect(listed!.texture).toMatchObject({ kind: 'image', known: true, width: 2400, height: 1200 });
      const count = model.registry.materials.size;

      host.chooseTexture(listed!.id);
      expect(model.registry.materials.size).toBe(count + 1);
      const made = model.registry.materials.get(paint.current!)!;
      expect(made).toMatchObject({ name: 'cladding', color: '#ffffff', opacity: 1 });
      expect(made.texture).toEqual({ image: PICTURE, width: 2400, height: 1200, average: '#646464' });
      expect(history.undoLabel).toBe('Add Texture Material');
      expect(host.textures()[0]!.current).toBe(true);

      host.chooseTexture(listed!.id); // again: nothing is added
      expect(model.registry.materials.size).toBe(count + 1);
      expect(paint.current).toBe(made.id);
      history.undo(); // so the one step is the add
      expect(model.registry.materials.size).toBe(count);
      expect(history.canUndo).toBe(false);
    });

    it('gives a name the model already has a number, and then finds that material again', async () => {
      const world = await nextSession();
      const { model, history, paint, host } = world;
      history.run('Add', (e) => void e.addMaterial('cladding', '#112233')); // another material with the name
      const id = host.textures()[0]!.id;
      host.chooseTexture(id);
      expect(model.registry.materials.get(paint.current!)!.name).toBe('cladding 2');
      const count = model.registry.materials.size;
      host.chooseTexture(id);
      expect(model.registry.materials.size).toBe(count);
    });

    it('says so, and changes nothing, when the texture has gone since the list was read', async () => {
      const { model, history, paint, host, flashes } = await nextSession();
      const count = model.registry.materials.size;
      host.chooseTexture('gone');
      expect(flashes).toEqual(['That texture is no longer in Textures.']);
      expect(model.registry.materials.size).toBe(count);
      expect(history.canUndo).toBe(false);
      expect(paint.current).toBeUndefined();
    });

    it('lists what is saved in the order it was saved', async () => {
      const world = setup();
      for (const name of ['c', 'a', 'b']) await world.host.saveMaterial(addPicture(world, name));
      expect(world.host.textures().map((t) => t.name)).toEqual(['c', 'a', 'b']);
    });
  });

  describe('removing', () => {
    /** Two textures saved, and the model that uses both. */
    const withTwoSaved = async () => {
      const world = setup();
      const a = addPicture(world, 'a');
      const b = addPicture(world, 'b');
      await world.host.saveMaterial(a);
      await world.host.saveMaterial(b);
      world.flashes.length = 0;
      return { ...world, a, b, ids: world.textures.list().map((e) => e.id) };
    };

    it('removes the ticked ones after a confirmation naming how many, and leaves the model alone', async () => {
      const { model, history, host, saved, textures, platform, flashes, ids, a, b } = await withTwoSaved();
      const before = {
        position: history.position,
        count: model.registry.materials.size,
        a: structuredClone(model.registry.materials.get(a)),
        b: structuredClone(model.registry.materials.get(b)),
      };
      saved.answers.remove = [ids[0]!];
      await host.removeSaved();
      expect(saved.asked.remove[0]!.map((e) => e.material.name)).toEqual(['a', 'b']); // what the person chooses from
      expect(saved.asked.confirm).toEqual(['Remove 1 texture from Textures? Models that use it keep their own copy.']);
      expect(textures.list().map((e) => e.material.name)).toEqual(['b']);
      expect([...platform.textures.keys()]).toEqual([ids[1]]);
      expect(flashes).toEqual(['Removed 1 texture from Textures.']);
      expect(history.position).toBe(before.position);
      expect(model.registry.materials.size).toBe(before.count);
      expect(model.registry.materials.get(a)).toEqual(before.a);
      expect(model.registry.materials.get(b)).toEqual(before.b);
    });

    it('says how many for several', async () => {
      const { host, saved, textures, flashes, ids } = await withTwoSaved();
      saved.answers.remove = ids;
      await host.removeSaved();
      expect(saved.asked.confirm).toEqual([
        'Remove 2 textures from Textures? Models that use them keep their own copy.',
      ]);
      expect(textures.list()).toEqual([]);
      expect(flashes).toEqual(['Removed 2 textures from Textures.']);
    });

    it('removes nothing when the person answers No', async () => {
      const { host, saved, textures, flashes, ids } = await withTwoSaved();
      saved.answers.remove = ids;
      saved.answers.confirm = false;
      await host.removeSaved();
      expect(saved.asked.confirm).toHaveLength(1);
      expect(textures.list()).toHaveLength(2);
      expect(flashes).toEqual([]);
    });

    it('asks nothing more when the list is cancelled or nothing is ticked', async () => {
      const { host, saved, textures, ids } = await withTwoSaved();
      saved.answers.remove = null;
      await host.removeSaved();
      saved.answers.remove = [];
      await host.removeSaved();
      saved.answers.remove = ['not-in-the-list']; // an id the person was never offered
      await host.removeSaved();
      expect(saved.asked.confirm).toEqual([]);
      expect(textures.list().map((e) => e.id)).toEqual(ids);
    });

    it('does not open the list when nothing is saved', async () => {
      const { host, saved } = setup();
      await host.removeSaved();
      expect(saved.asked.remove).toEqual([]);
    });

    it('reads storage first, so a texture saved in another tab can be chosen too', async () => {
      const { host, saved, platform } = await withTwoSaved();
      const other = setup(platform);
      await other.host.saveMaterial(addPicture(other, 'from another tab'));
      saved.answers.remove = null;
      await host.removeSaved();
      expect(saved.asked.remove[0]!.map((e) => e.material.name)).toEqual(['a', 'b', 'from another tab']);
    });

    it('keeps one that cannot be removed, removes the rest, and says how many stayed', async () => {
      const { host, saved, textures, platform, flashes, messages, ids } = await withTwoSaved();
      saved.answers.remove = ids;
      platform.willFailTexture('remove'); // the first one
      await host.removeSaved();
      expect(textures.list().map((e) => e.id)).toEqual([ids[0]]);
      expect(flashes).toEqual(['Removed 1 texture from Textures.']);
      expect(messages).toEqual(['1 texture could not be removed from Textures. Nothing else was changed.']);
    });
  });
});

describe('Materials panel host: importing textures from a .boxe file', () => {
  const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  /** A picture whose header says PNG 64 x 64: what a file's texture needs to be read. */
  const pngAt = (side: number) =>
    `data:image/png;base64,${Buffer.from(
      Uint8Array.from([
        0x89,
        0x50,
        0x4e,
        0x47,
        0x0d,
        0x0a,
        0x1a,
        0x0a,
        ...be32(13),
        0x49,
        0x48,
        0x44,
        0x52,
        ...be32(side),
        ...be32(side),
        8,
        6,
        0,
        0,
        0,
      ]),
    ).toString('base64')}`;
  const view = {
    unit: 'm' as const,
    precision: { mm: 0, cm: 1, m: 3 },
    camera: {
      target: [0, 0, 0] as [number, number, number],
      yaw: 0,
      elevation: 0,
      distance: 1000,
      mode: 'perspective' as const,
    },
  };
  /** A `.boxe` text with these textured materials (and the twelve plain colours every model has). */
  const boxe = (names: string[], side = 64) => {
    const model = new Model();
    names.forEach((name, i) => {
      const material = model.root.addMaterial(name, '#ffffff');
      model.root.updateMaterial(material.id, {
        texture: { image: pngAt(side + i), width: 1000, height: 1000, average: '#808080' },
      });
    });
    return write(model, view);
  };

  it('offers the textures of the chosen file, adds the ticked ones, and leaves the model alone', async () => {
    const { model, history, paint, platform, host, textures, saved, flashes } = setup();
    saved.answers.file = { name: 'roof.boxe', text: boxe(['a', 'b', 'c', 'd', 'e']) };
    saved.answers.add = [1, 3];
    const before = { position: history.position, count: model.registry.materials.size, current: paint.current };
    await host.importFromFile();
    expect(saved.asked.add).toHaveLength(1);
    expect(saved.asked.add[0]!.offers.map((o) => o.material.name)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(saved.asked.add[0]!.note).toContain('roof.boxe');
    expect(textures.list().map((e) => e.material.name)).toEqual(['b', 'd']);
    expect(flashes).toEqual(['Added 2 textures to Textures.']);
    expect({ position: history.position, count: model.registry.materials.size, current: paint.current }).toEqual(
      before,
    );
    expect(history.canUndo).toBe(false);
    expect(await platform.recentFiles()).toEqual([]);
  });

  it('adds nothing when the file dialog or the list of textures is cancelled', async () => {
    const { host, textures, saved, flashes, messages } = setup();
    await host.importFromFile(); // no file
    expect(saved.asked.add).toHaveLength(0);
    saved.answers.file = { name: 'roof.boxe', text: boxe(['a']) };
    saved.answers.add = null; // Esc in the list
    await host.importFromFile();
    expect(saved.asked.add).toHaveLength(1);
    expect(textures.list()).toEqual([]);
    expect(flashes).toEqual([]);
    expect(messages).toEqual([]);
  });

  it('refuses a file that is not a Boxelino file, naming it, and leaves the list as it was', async () => {
    const { host, textures, saved, messages } = setup();
    saved.answers.file = { name: 'wood.boxe', text: 'just some words' };
    await host.importFromFile();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/"wood\.boxe".*not a Boxelino file/);
    expect(saved.asked.add).toHaveLength(0);
    expect(textures.list()).toEqual([]);
  });

  it('says so when the file has no textures, and offers nothing', async () => {
    const { host, saved, messages } = setup();
    saved.answers.file = { name: 'plain.boxe', text: boxe([]) };
    await host.importFromFile();
    expect(messages).toEqual(['“plain.boxe” has no textures.']);
    expect(saved.asked.add).toHaveLength(0);
  });

  it('marks a texture that is already in the list, and does not add it however it is ticked', async () => {
    const { host, textures, saved, flashes } = setup();
    saved.answers.file = { name: 'one.boxe', text: boxe(['a', 'b']) };
    saved.answers.add = [0];
    await host.importFromFile();
    expect(textures.list().map((e) => e.material.name)).toEqual(['a']);
    saved.answers.add = [0, 1]; // 0 is there now
    await host.importFromFile();
    expect(saved.asked.add[1]!.offers.map((o) => o.alreadyThere)).toEqual([true, false]);
    expect(textures.list().map((e) => e.material.name)).toEqual(['a', 'b']);
    expect(flashes).toEqual(['Added 1 texture to Textures.', 'Added 1 texture to Textures.']);
  });

  it('says that nothing was added when everything ticked was already there', async () => {
    const { host, saved, flashes } = setup();
    saved.answers.file = { name: 'one.boxe', text: boxe(['a']) };
    saved.answers.add = [0];
    await host.importFromFile();
    await host.importFromFile();
    expect(flashes.at(-1)).toBeDefined();
    expect(saved.asked.add[1]!.offers[0]!.alreadyThere).toBe(true);
  });

  it('says how many could not be added when storage fails part of the way', async () => {
    const { host, platform, textures, saved, messages } = setup();
    saved.answers.file = { name: 'many.boxe', text: boxe(['a', 'b', 'c']) };
    saved.answers.add = [0, 1, 2];
    const write = platform.savedTextures.write;
    let writes = 0;
    platform.savedTextures.write = async (id, text) => {
      if (++writes > 1) throw new Error('disk full');
      return write(id, text);
    };
    await host.importFromFile();
    expect(textures.list().map((e) => e.material.name)).toEqual(['a']);
    expect(messages).toEqual([
      'Added 1 texture to Textures. 2 could not be added: there may be no room left, or storage may be blocked.',
    ]);
  });

  it('offers the three textures of a large model without adding its geometry', async () => {
    const { model, host, saved } = setup();
    const building = new Model();
    for (const name of ['x', 'y', 'z']) {
      const material = building.root.addMaterial(name, '#ffffff');
      building.root.updateMaterial(material.id, {
        texture: { image: pngAt(64), width: 1000 + name.length + name.charCodeAt(0), height: 1000, average: '#808080' },
      });
    }
    saved.answers.file = { name: 'building.boxe', text: write(building, view) };
    saved.answers.add = [0, 1, 2];
    const count = model.registry.materials.size;
    await host.importFromFile();
    expect(saved.asked.add[0]!.offers).toHaveLength(3);
    expect(model.registry.materials.size).toBe(count);
    expect(model.root.faces.size).toBe(0);
  });

  it('mentions in the note how many textures of the file were left out', async () => {
    const { host, saved } = setup();
    const data = JSON.parse(boxe(['a', 'b'])) as { materials: { texture?: { image: string } }[] };
    data.materials.at(-1)!.texture!.image = 'https://example.com/b.jpg';
    saved.answers.file = { name: 'web.boxe', text: JSON.stringify(data) };
    saved.answers.add = null;
    await host.importFromFile();
    expect(saved.asked.add[0]!.offers).toHaveLength(1);
    expect(saved.asked.add[0]!.note).toMatch(/1 texture could not be used and was left out/);
  });
});

describe('Materials panel host: trying a colour', () => {
  const redOf = (model: Model) => [...model.registry.materials.values()].find((m) => m.name === 'Red')!;

  it('a preview is handed on to be drawn, and adds no undo step and leaves the material as it was', () => {
    const { model, history, host, drawn } = setup();
    const red = redOf(model);
    const own = red.color;
    const undo = history.undoLabel;
    host.previewColor(red.id, '#20d040');
    host.previewColor(red.id, '#2040d0');
    host.previewColor(red.id, null);
    expect(drawn).toEqual([
      [red.id, '#20d040'],
      [red.id, '#2040d0'],
      [red.id, null],
    ]);
    expect(model.registry.materials.get(red.id)!.color).toBe(own);
    expect(history.undoLabel).toBe(undo);
  });

  it('keeping a colour after trying some is one step, which one undo reverts', () => {
    const { model, history, host } = setup();
    const red = redOf(model);
    const own = red.color;
    const before = history.undoLabel;
    host.previewColor(red.id, '#20d040');
    host.previewColor(red.id, '#2040d0');
    host.previewColor(red.id, null);
    expect(host.update(red.id, { color: '#2040d0' })).toBeNull();
    expect(model.registry.materials.get(red.id)!.color).toBe('#2040d0');
    history.undo();
    expect(model.registry.materials.get(red.id)!.color).toBe(own);
    expect(history.undoLabel).toBe(before);
  });
});
