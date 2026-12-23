import { describe, expect, it } from 'vitest';
import { type ImportOptions, type ImportPrompt, importImageTexture, linkedSize } from '../src/app/imageImport';
import { PaintState } from '../src/app/PaintState';
import { SavedTextures } from '../src/app/SavedTextures';
import { History } from '../src/commands/History';
import { Model } from '../src/core/Model';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';
import type { DecodedImage, ImageCodec } from '../src/render/imageCodec';
import { averageColour, storedSize } from '../src/textures/imageFile';
import { makeSeamless } from '../src/textures/seamless';

/** A picture darker towards the bottom right, so its edges do not meet. */
const picture = (width: number, height: number): DecodedImage => {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i += 4) pixels.set([220 - (90 * x) / width, 200 - (60 * y) / height, 120, 255], i);
  return { width, height, pixels };
};

/** A codec for a file of the given size, whose "JPEG" says which pixels it was made from. */
const fakeCodec = (width: number, height: number) => {
  const encoded: DecodedImage[] = [];
  const decodedAt: (number | undefined)[] = [];
  const codec: ImageCodec = {
    async decode(_bytes, _type, maxSide) {
      decodedAt.push(maxSide);
      const size = storedSize(width, height, maxSide);
      return picture(size.width, size.height);
    },
    scale: (image, maxSide) => {
      const size = storedSize(image.width, image.height, maxSide);
      return size.width === image.width ? image : picture(size.width, size.height);
    },
    encodeJpeg: (image) => {
      encoded.push(image);
      return `data:image/jpeg;base64,${btoa(`${image.width}x${image.height}`)}`;
    },
    decodeDataUrl: async () => null,
  };
  return { codec, encoded, decodedAt };
};

/** The first bytes of a PNG; its header's size only has to be allowed. */
const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 64, 0, 0, 0, 64, 8, 6,
  0, 0, 0,
]);

/** Ids for the list's entries, one after the other. */
const counter = () => {
  let n = 0;
  return () => `t${++n}`;
};

/** Imports a file of the given size, the dialog answering with `answer`. */
const setup = (width: number, height: number, answer: (prompt: ImportPrompt) => ImportOptions | null) => {
  const model = new Model();
  const history = new History(model);
  const paint = new PaintState();
  const platform = new MemoryPlatform();
  const textures = new SavedTextures(platform.savedTextures, { newId: counter() });
  const flashes: string[] = [];
  const { codec, encoded, decodedAt } = fakeCodec(width, height);
  const prompts: ImportPrompt[] = [];
  const messages: string[] = [];
  const run = () => {
    platform.willOpen(platform.addFile('marble.png', PNG));
    return importImageTexture(model, history, paint, {
      platform,
      codec,
      textures,
      groups: () => ['Wood', 'Masonry'],
      // Like the real settings, whose methods read their own state: they fail when called detached.
      units: new (class {
        scale = 1;
        format(mm: number) {
          return String(mm * this.scale);
        }
        parse(text: string) {
          return Number.isFinite(Number(text)) ? Number(text) * this.scale : null;
        }
      })(),
      flash: (text) => void flashes.push(text),
      askImportOptions: async (prompt) => {
        prompts.push(prompt);
        return answer(prompt);
      },
      message: async (text) => void messages.push(text),
    });
  };
  return { model, history, paint, platform, codec, encoded, decodedAt, prompts, messages, flashes, textures, run };
};

const asItIs: ImportOptions = { seamless: null };
const seamless = (seam: number): ImportOptions => ({ seamless: { evenLighting: true, seam } });

describe('importing an image: the question how', { timeout: 30_000 }, () => {
  it('names the file and shows the image, or the tile the settings make', async () => {
    let plain: DecodedImage | undefined;
    let tile: DecodedImage | undefined;
    const { prompts, run } = setup(400, 300, (prompt) => {
      plain = prompt.preview(asItIs);
      tile = prompt.preview(seamless(0.2));
      return null;
    });
    await run();
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toMatchObject({ fileName: 'marble.png', canSeamless: true });
    expect(plain).toEqual(picture(400, 300));
    expect(tile).toEqual(makeSeamless(picture(400, 300), { evenLighting: true, seam: 0.2 }));
  });

  it('cancelling records nothing and keeps the current material', async () => {
    const { model, history, paint, encoded, messages, run } = setup(400, 300, () => null);
    const current = model.registry.materials.keys().next().value!;
    paint.current = current;
    const count = model.registry.materials.size;
    expect(await run()).toBeNull();
    expect(model.registry.materials.size).toBe(count);
    expect(history.canUndo).toBe(false);
    expect(paint.current).toBe(current);
    expect(encoded).toEqual([]);
    expect(messages).toEqual([]);
  });

  it('says when an image is too small to be made seamless, and still imports it as it is', async () => {
    const { model, prompts, run } = setup(48, 48, () => asItIs);
    const id = await run();
    expect(prompts[0]!.canSeamless).toBe(false);
    expect(model.registry.materials.get(id!)!.texture).toMatchObject({ width: 1000, height: 1000 });
  });

  it('is not asked for a file that cannot be decoded', async () => {
    const { codec, prompts, messages, history, run } = setup(400, 300, () => asItIs);
    codec.decode = async () => {
      throw new Error('damaged');
    };
    expect(await run()).toBeNull();
    expect(prompts).toEqual([]);
    expect(messages).toEqual(['"marble.png" could not be read as an image. It may be damaged.']);
    expect(history.canUndo).toBe(false);
  });
});

describe('importing an image as it is', { timeout: 30_000 }, () => {
  it('keeps the file decoded at 1024 px, as if it was never asked about', async () => {
    const { model, paint, encoded, decodedAt, run } = setup(1600, 900, (prompt) => {
      prompt.preview(seamless(0.1)); // Looking at the tile first changes nothing.
      return asItIs;
    });
    const id = await run();
    const kept = picture(1024, 576);
    expect(decodedAt).toEqual([1366, 1024]);
    expect(encoded).toHaveLength(1);
    expect(encoded[0]!.width).toBe(1024);
    expect(encoded[0]!.pixels).toEqual(kept.pixels);
    expect(paint.current).toBe(id);
    expect(model.registry.materials.get(id!)).toEqual({
      id,
      name: 'marble',
      color: '#ffffff',
      opacity: 1,
      texture: {
        image: `data:image/jpeg;base64,${btoa('1024x576')}`,
        width: 1000,
        height: 562.5,
        average: averageColour(kept.pixels),
      },
    });
  });
});

describe('importing an image made seamless', { timeout: 30_000 }, () => {
  it("keeps the tile, with the tile's size and average colour", async () => {
    const { model, history, paint, encoded, run } = setup(500, 400, () => seamless(0.12));
    const count = model.registry.materials.size;
    const id = await run();
    const tile = makeSeamless(picture(500, 400), { evenLighting: true, seam: 0.12 });
    expect([tile.width, tile.height]).toEqual([440, 352]);
    expect(encoded).toEqual([tile]);
    expect(model.registry.materials.get(id!)!.texture).toEqual({
      image: `data:image/jpeg;base64,${btoa('440x352')}`,
      width: 1000,
      height: 800,
      average: averageColour(tile.pixels),
    });
    expect(paint.current).toBe(id);
    expect(model.registry.materials.size).toBe(count + 1);
    history.undo();
    expect(model.registry.materials.size).toBe(count);
    expect(history.canUndo).toBe(false);
  });

  it('scales a tile over 1024 px down, and starts it 1 m on its longer side', async () => {
    // 1200 x 800 at 12 % leaves 1056 x 704.
    const { model, encoded, run } = setup(1200, 800, () => seamless(0.12));
    const id = await run();
    expect(encoded[0]).toMatchObject({ width: 1024, height: 683 });
    const texture = model.registry.materials.get(id!)!.texture!;
    expect(texture.width).toBe(1000);
    expect(Math.abs(texture.height - 667)).toBeLessThan(1);
  });

  it('still keeps 1024 px of a large image with the widest seam', async () => {
    const { encoded, run } = setup(4000, 3000, () => seamless(0.25));
    await run();
    expect(encoded[0]!.width).toBe(1024);
    expect(Math.abs(encoded[0]!.height - 768)).toBeLessThanOrEqual(1);
  });
});

describe('importing an image: group, size and the Textures list', { timeout: 30_000 }, () => {
  it('offers the starting size, the groups in use and the display unit to the dialog', async () => {
    const { prompts, run } = setup(1200, 800, () => null);
    await run();
    expect(prompts[0]!.startSize).toEqual({ width: 1000, height: 666.67 });
    expect(prompts[0]!.groups).toEqual(['Wood', 'Masonry']);
    expect(prompts[0]!.format(2400)).toBe('2400');
    expect(prompts[0]!.parse('600')).toBe(600);
    expect(prompts[0]!.parse('wide')).toBeNull();
  });

  it('gives the model and the list the group and size asked for, the same texture in both', async () => {
    const { model, textures, flashes, run } = setup(1200, 800, () => ({
      ...asItIs,
      group: 'Masonry',
      size: { width: 2400, height: 1600 },
    }));
    const id = await run();
    const material = model.registry.materials.get(id!)!;
    expect(material).toMatchObject({ name: 'marble', group: 'Masonry', texture: { width: 2400, height: 1600 } });
    expect(textures.list()).toHaveLength(1);
    expect(textures.list()[0]!.material).toEqual({
      name: 'marble',
      color: '#ffffff',
      opacity: 1,
      group: 'Masonry',
      texture: material.texture,
    });
    expect(flashes).toEqual([]);
  });

  it('files the texture under no group when none is typed, and tidies one that is', async () => {
    const plain = setup(400, 300, () => ({ ...asItIs, group: '  ' }));
    const plainId = await plain.run();
    expect(plain.model.registry.materials.get(plainId!)).not.toHaveProperty('group');
    expect(plain.textures.list()[0]!.material).not.toHaveProperty('group');

    const spelled = setup(400, 300, () => ({ ...asItIs, group: ' wood ' }));
    const spelledId = await spelled.run();
    expect(spelled.model.registry.materials.get(spelledId!)!.group).toBe('Wood');
    expect(spelled.textures.list()[0]!.material.group).toBe('Wood');
  });

  it('starts at 1 m on the longer side when the dialog gives no size, as before', async () => {
    const { model, textures, run } = setup(1200, 800, () => asItIs);
    const id = await run();
    const texture = model.registry.materials.get(id!)!.texture!;
    expect(texture.width).toBe(1000);
    expect(Math.abs(texture.height - 666.67)).toBeLessThan(1);
    expect(textures.list()[0]!.material.texture).toEqual(texture);
  });

  it('refuses a size of zero or less with a message, and adds nothing anywhere', async () => {
    const { model, history, textures, messages, run } = setup(400, 300, () => ({
      ...asItIs,
      size: { width: 0, height: 0 },
    }));
    const count = model.registry.materials.size;
    expect(await run()).toBeNull();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/must be above zero/);
    expect(model.registry.materials.size).toBe(count);
    expect(history.canUndo).toBe(false);
    expect(textures.list()).toEqual([]);
  });

  it('keeps the model material and says so when the list cannot be written', async () => {
    const { model, platform, textures, messages, run } = setup(400, 300, () => asItIs);
    platform.willFailTexture('write');
    const count = model.registry.materials.size;
    const id = await run();
    expect(id).not.toBeNull();
    expect(model.registry.materials.size).toBe(count + 1);
    expect(textures.list()).toEqual([]);
    expect(messages).toEqual([
      '“marble” was added to the model but could not be added to Textures. There may be no room left, or storage may be blocked.',
    ]);
  });

  it('adds the material to the model as one undo step, and the list copy stays when it is undone', async () => {
    const { model, history, textures, run } = setup(400, 300, () => asItIs);
    const count = model.registry.materials.size;
    await run();
    history.undo();
    expect(model.registry.materials.size).toBe(count);
    expect(textures.list().map((e) => e.material.name)).toEqual(['marble']);
  });

  it('says that the texture was already in the list when the same picture is imported again', async () => {
    const { textures, flashes, model, run } = setup(400, 300, () => asItIs);
    await run();
    const second = await run();
    expect(model.registry.materials.get(second!)!.name).toBe('marble 2'); // the model gets its own
    expect(textures.list()).toHaveLength(1);
    expect(flashes).toEqual(['“marble 2” was already in Textures.']);
  });
});

describe('the size of one repeat in the Import Image dialog', () => {
  it('follows the tile: typing one side sets the other in its proportion', () => {
    expect(linkedSize('width', 2400, 2 / 3)).toEqual({ width: 2400, height: 1600 });
    expect(linkedSize('height', 600, 0.5)).toEqual({ width: 1200, height: 600 });
  });
});
