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

  it('gives no slot to what cannot be drawn: no texture, an image, an unknown pattern', () => {
    const library = new TextureLibrary(SIZE);
    expect(library.slotFor(material('m1', undefined))).toBe(0);
    expect(library.slotFor(material('m2', { image: 'data:image/png;base64,AAAA', width: 10, height: 10 }))).toBe(0);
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
    table.version = 0;
    m.texture = pattern('oak', 600, 700, true);
    expect(library.slotFor(m)).toBe(slot);
    expect(entry(library, slot)).toEqual([0, 600, 700, 1]);
    expect(table.version).toBeGreaterThan(0);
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
