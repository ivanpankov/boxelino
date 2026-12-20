import { describe, expect, it } from 'vitest';
import { materialsHost } from '../src/app/materialsHost';
import { PaintState } from '../src/app/PaintState';
import { History } from '../src/commands/History';
import { Model } from '../src/core/Model';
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

const setup = () => {
  const model = new Model();
  const history = new History(model);
  const paint = new PaintState();
  const platform = new MemoryPlatform();
  const codec = fakeCodec();
  const messages: string[] = [];
  const host = materialsHost(model, history, paint, new UnitSettings(), {
    platform,
    codec,
    askImportOptions: async () => ({ seamless: null }),
    message: async (text) => void messages.push(text),
  });
  return { model, history, paint, platform, codec, messages, host };
};

/** The first bytes of a PNG that says it is 4000 x 2000 px. */
const PNG_4000_2000 = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x0f, 0xa0, 0, 0, 0x07, 0xd0,
  8, 6, 0, 0, 0,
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
    const { model, history, paint, host } = setup();
    const count = model.registry.materials.size;
    host.chooseTexture('oak');
    expect(model.registry.materials.size).toBe(count + 1);
    const oak = host.materials(false).find((m) => m.name === 'Oak')!;
    expect(paint.current).toBe(oak.id);
    expect(oak.texture).toMatchObject({ pattern: 'oak', name: 'Oak', known: true, turned: false });
    // The second time nothing is added, and it is current again after another material was.
    paint.current = model.registry.materials.keys().next().value;
    host.chooseTexture('oak');
    expect(model.registry.materials.size).toBe(count + 1);
    expect(paint.current).toBe(oak.id);
    history.undo();
    expect(model.registry.materials.size).toBe(count);
  });

  it('lists the texture of each material, and plain materials have none', () => {
    const { model, host } = setup();
    host.chooseTexture('red-brick');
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
    const { host, paint } = setup();
    host.chooseTexture('oak');
    const list = host.materials(false);
    const oak = list.find((m) => m.name === 'Oak')!;
    expect(materialTabStop(list, null)).toBe(oak.id);
    expect(list.filter((m) => m.current)).toHaveLength(1);
    paint.current = list[0]!.id;
    expect(materialTabStop(host.materials(false), null)).toBe(list[0]!.id);
    expect(materialTabStop(host.materials(false), oak.id)).toBe(oak.id);
  });

  it('edits the size and turn as undo steps, and refuses a size of zero or less, leaving the value', () => {
    const { model, history, host } = setup();
    host.chooseTexture('oak');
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

  it('duplicating a textured material copies its texture, not shares it', () => {
    const { model, host } = setup();
    host.chooseTexture('oak');
    const id = host.materials(false).find((m) => m.name === 'Oak')!.id;
    host.duplicate(id);
    const copy = host.materials(false).find((m) => m.name === 'Oak copy')!;
    expect(copy.texture).toMatchObject({ pattern: 'oak' });
    expect(model.registry.materials.get(copy.id)!.texture).toEqual(model.registry.materials.get(id)!.texture);
    expect(model.registry.materials.get(copy.id)!.texture).not.toBe(model.registry.materials.get(id)!.texture);
  });
});
