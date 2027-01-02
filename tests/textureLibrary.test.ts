import { describe, expect, it } from 'vitest';
import type { Material } from '../src/core/Material';
import { TextureLibrary } from '../src/render/TextureLibrary';
import { TEXTURES, generate } from '../src/textures/catalogue';

const SIZE = 8;
const material = (id: string, texture: Material['texture'], opacity = 1): Material => ({
  id,
  name: id,
  color: '#ffffff',
  opacity,
  ...(texture && { texture }),
});
const pattern = (name: string, width = 500, height = 400, turned?: true) =>
  ({ pattern: name, width, height, ...(turned && { turned }) }) as const;
const entry = (library: TextureLibrary, slot: number) => [
  ...(library.uniforms.slotTable.value.image.data as Float32Array).slice(slot * 4, slot * 4 + 4),
];

describe('texture library', () => {
  it('gives each textured material a slot, and the same one every time', () => {
    const library = new TextureLibrary(SIZE);
    const a = material('m1', pattern('oak'));
    const b = material('m2', pattern('red-brick'));
    expect(library.slotFor(a)).toBe(1);
    expect(library.slotFor(b)).toBe(2);
    expect(library.slotFor(a)).toBe(1);
    expect(library.slots).toBe(2);
  });

  it('gives no slot to what cannot be drawn: no texture, an image that is an address, an unknown pattern', () => {
    const library = new TextureLibrary(SIZE);
    expect(library.slotFor(material('m1', undefined))).toBe(0);
    expect(library.slotFor(material('m2', { image: 'https://example.com/brick.png', width: 10, height: 10 }))).toBe(0);
    expect(library.slotFor(material('m3', pattern('herringbone-oak')))).toBe(0);
    expect(library.slots).toBe(0);
    expect(library.layers).toBe(0);
  });

  it('shares one layer between materials with the same pattern, and fills it with the pattern', () => {
    const library = new TextureLibrary(SIZE);
    library.slotFor(material('m1', pattern('oak', 500, 400)));
    library.slotFor(material('m2', pattern('oak', 900, 900, true)));
    library.slotFor(material('m3', pattern('fabric')));
    expect(library.layers).toBe(2);
    const array = library.uniforms.textureArray.value;
    const data = array.image.data as Uint8Array;
    const bytes = SIZE * SIZE * 4;
    expect([...data.slice(0, bytes)]).toEqual([...generate('oak', SIZE)!]);
    expect([...data.slice(bytes, 2 * bytes)]).toEqual([...generate('fabric', SIZE)!]);
    expect(array.image.width).toBe(SIZE);
  });

  it("writes a slot's layer, size and turn into the table, and rewrites them when the material is edited", () => {
    const library = new TextureLibrary(SIZE);
    const m = material('m1', pattern('oak', 500, 400));
    const slot = library.slotFor(m);
    expect(entry(library, slot)).toEqual([0, 500, 400, 0]);
    const table = library.uniforms.slotTable.value;
    const unedited = table.version;
    m.texture = pattern('oak', 600, 700, true);
    expect(library.slotFor(m)).toBe(slot);
    expect(entry(library, slot)).toEqual([0, 600, 700, 1]);
    expect(table.version).toBeGreaterThan(unedited);
    // The same values again change nothing, so the table is not sent to the GPU again.
    const version = table.version;
    library.slotFor(m);
    expect(table.version).toBe(version);
    // Another pattern in the same slot moves it to that pattern's layer.
    m.texture = pattern('fabric', 100, 100);
    expect(library.slotFor(m)).toBe(slot);
    expect(entry(library, slot)).toEqual([1, 100, 100, 0]);
    // Slot 0, "no texture", is always a readable entry.
    expect(entry(library, 0)).toEqual([0, 1, 1, 0]);
  });

  it('grows the array by doubling and keeps the layers it had', () => {
    const library = new TextureLibrary(SIZE);
    const capacities = new Set<number>();
    TEXTURES.forEach((t, i) => {
      library.slotFor(material(`m${i}`, pattern(t.id)));
      capacities.add(library.layerCapacity);
    });
    expect(library.layers).toBe(26);
    expect([...capacities]).toEqual([4, 8, 16, 32]);
    const array = library.uniforms.textureArray.value;
    expect(array.image.depth).toBe(32);
    const data = array.image.data as Uint8Array;
    const bytes = SIZE * SIZE * 4;
    for (const i of [0, 3, 4, 12, 25])
      expect([...data.slice(i * bytes, (i + 1) * bytes)], TEXTURES[i]!.id).toEqual([
        ...generate(TEXTURES[i]!.id, SIZE)!,
      ]);
    // Every layer is sent to the GPU once the array is new.
    expect(array.layerUpdates.size).toBe(26);
  });

  it('gives at most 255 materials a slot, the rest draw their colour, and frees slots on release', () => {
    const library = new TextureLibrary(SIZE);
    const all = Array.from({ length: 300 }, (_, i) => material(`m${i}`, pattern('fabric')));
    const slots = all.map((m) => library.slotFor(m));
    expect(slots.slice(0, 255)).toEqual(Array.from({ length: 255 }, (_, i) => i + 1));
    expect(slots.slice(255).every((s) => s === 0)).toBe(true);
    // Deleted or untextured materials give their slots back.
    const kept = new Map(all.slice(0, 250).map((m) => [m.id, m]));
    kept.get('m0')!.texture = undefined;
    library.release(kept);
    expect(library.slots).toBe(249);
    expect(library.slotFor(all[260]!)).toBe(1); // the first free slot, m0's
    expect(library.slotFor(all[261]!)).toBe(251);
  });
});

describe('texture library: images', () => {
  const IMG_A = 'data:image/jpeg;base64,AAAA';
  const IMG_B = 'data:image/png;base64,BBBB';
  const image = (src: string, extra: Partial<{ width: number; height: number; turned: true; average: string }> = {}) =>
    ({ image: src, width: 1000, height: 500, ...extra }) as const;
  const bytes = SIZE * SIZE * 4;
  const layerData = (library: TextureLibrary, layer: number) => [
    ...(library.uniforms.textureArray.value.image.data as Uint8Array).slice(layer * bytes, (layer + 1) * bytes),
  ];

  /** An image source whose reads finish when the test says so. */
  const source = () => {
    const asked: { image: string; width: number; height: number; finish: (p: Uint8ClampedArray | null) => void }[] = [];
    return {
      asked,
      decodeDataUrl: (img: string, width: number, height: number) =>
        new Promise<Uint8ClampedArray | null>((finish) => asked.push({ image: img, width, height, finish })),
    };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  /** A picture whose row y is filled with the value y + 1, so a flip shows. */
  const rows = () => {
    const pixels = new Uint8ClampedArray(bytes);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) pixels.set([y + 1, 0, 0, 255], (y * SIZE + x) * 4);
    return pixels;
  };

  it('gives an image a slot at once, filled with its average colour, and reads it once', () => {
    const images = source();
    const library = new TextureLibrary(SIZE, { images });
    const slot = library.slotFor(material('m1', image(IMG_A, { average: '#102030' })));
    expect(slot).toBe(1);
    expect(library.layers).toBe(1);
    expect(layerData(library, 0).slice(0, 8)).toEqual([0x10, 0x20, 0x30, 255, 0x10, 0x20, 0x30, 255]);
    expect(images.asked).toHaveLength(1);
    expect(images.asked[0]).toMatchObject({ image: IMG_A, width: SIZE, height: SIZE });
    library.slotFor(material('m1', image(IMG_A, { average: '#102030' })));
    expect(images.asked).toHaveLength(1);
  });

  it('is white until read when the average colour is not known', () => {
    const library = new TextureLibrary(SIZE, { images: source() });
    library.slotFor(material('m1', image(IMG_A)));
    expect(new Set(layerData(library, 0))).toEqual(new Set([255]));
  });

  it('replaces the layer with the image when it has been read, top row last, and calls onUpdate once', async () => {
    const images = source();
    let updates = 0;
    const library = new TextureLibrary(SIZE, { images, onUpdate: () => void updates++ });
    library.slotFor(material('m1', image(IMG_A, { average: '#102030' })));
    const array = library.uniforms.textureArray.value;
    array.layerUpdates.clear();
    images.asked[0]!.finish(rows());
    await settle();
    expect(updates).toBe(1);
    expect(array.layerUpdates.has(0)).toBe(true);
    const data = layerData(library, 0);
    // Layer row 0 (v = 0, the bottom) holds the image's last row, 8; the top row of the image, 1, is last.
    expect(data[0]).toBe(SIZE);
    expect(data[(SIZE - 1) * SIZE * 4]).toBe(1);
  });

  it('shows the material colour when an image cannot be read: the layer goes white', async () => {
    const images = source();
    let updates = 0;
    const library = new TextureLibrary(SIZE, { images, onUpdate: () => void updates++ });
    library.slotFor(material('m1', image(IMG_A, { average: '#102030' })));
    images.asked[0]!.finish(null);
    await settle();
    expect(new Set(layerData(library, 0))).toEqual(new Set([255]));
    expect(updates).toBe(1);
  });

  it('shares one layer between materials with one image, and gives another image its own', () => {
    const images = source();
    const library = new TextureLibrary(SIZE, { images });
    library.slotFor(material('m1', image(IMG_A)));
    library.slotFor(material('m2', image(IMG_A, { width: 2400, height: 1200 })));
    library.slotFor(material('m3', image(IMG_B)));
    expect(library.layers).toBe(2);
    expect(images.asked.map((a) => a.image)).toEqual([IMG_A, IMG_B]);
    expect(entry(library, 1)[0]).toBe(entry(library, 2)[0]);
    expect(entry(library, 3)[0]).not.toBe(entry(library, 1)[0]);
  });

  it('flags an image in the table, with its size, and a turned one both ways', () => {
    const library = new TextureLibrary(SIZE, { images: source() });
    library.slotFor(material('m1', image(IMG_A)));
    library.slotFor(material('m2', image(IMG_A, { turned: true, width: 2400, height: 1200 })));
    library.slotFor(material('m3', pattern('oak', 500, 400, true)));
    expect(entry(library, 1)).toEqual([0, 1000, 500, 2]);
    expect(entry(library, 2)).toEqual([0, 2400, 1200, 3]);
    expect(entry(library, 3)).toEqual([1, 500, 400, 1]);
  });

  it('gives an image that is not a data URL no slot and reads nothing', () => {
    const images = source();
    const library = new TextureLibrary(SIZE, { images });
    for (const bad of [
      'https://example.com/a.png',
      'blob:https://example.com/1',
      'file:///a.png',
      'data:image/svg+xml;base64,AAAA',
    ])
      expect(library.slotFor(material('m1', image(bad))), bad).toBe(0);
    expect(images.asked).toHaveLength(0);
    expect(library.layers).toBe(0);
  });

  it('reuses the layer of an image no material has any more, and ignores a read that finishes late', async () => {
    const images = source();
    const library = new TextureLibrary(SIZE, { images });
    const a = material('m1', image(IMG_A));
    library.slotFor(a);
    library.slotFor(material('m2', pattern('oak')));
    expect(library.layers).toBe(2);
    // The material is deleted: its layer is free, and the next image takes it.
    library.release(new Map());
    expect(library.layers).toBe(1); // the pattern stays
    library.slotFor(material('m3', image(IMG_B, { average: '#0000ff' })));
    expect(library.layers).toBe(2);
    expect(library.layerCapacity).toBe(4);
    // Every slot was released, so the new image has slot 1; it took the freed layer 0, the oak's layer 1 stays.
    expect(entry(library, 1)[0]).toBe(0);
    // The first image's read finishes now: it must not overwrite the second image.
    images.asked[0]!.finish(rows());
    await settle();
    expect(layerData(library, 0).slice(0, 4)).toEqual([0, 0, 255, 255]);
  });

  it('keeps the layer of an image another material still uses', () => {
    const library = new TextureLibrary(SIZE, { images: source() });
    const a = material('m1', image(IMG_A));
    const b = material('m2', image(IMG_A, { width: 10, height: 10 }));
    library.slotFor(a);
    library.slotFor(b);
    library.release(new Map([[b.id, b]]));
    expect(library.layers).toBe(1);
    expect(library.slots).toBe(1);
  });

  it('works without an image source: an image stays at its average colour', () => {
    const library = new TextureLibrary(SIZE);
    expect(library.slotFor(material('m1', image(IMG_A, { average: '#ff0000' })))).toBe(1);
    expect(layerData(library, 0).slice(0, 4)).toEqual([255, 0, 0, 255]);
  });
});
