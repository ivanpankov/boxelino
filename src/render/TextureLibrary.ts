import {
  DataArrayTexture,
  DataTexture,
  FloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  NearestFilter,
  RGBAFormat,
  RepeatWrapping,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three';
import { type Material, isPatternTexture } from '../core/Material';
import { generate } from '../textures/catalogue';

/** The size of one layer of the texture array: one repeat of a pattern, in pixels. */
export const LAYER_SIZE = 512;
/** Slot 0 means "no texture", so a table of 256 holds 255 textured materials. */
export const MAX_SLOTS = 256;
const INITIAL_LAYERS = 4;

/** The two uniforms every textured material shares (the same objects everywhere, so a change reaches all). */
export interface TextureUniforms {
  /** One layer per pattern in use. */
  textureArray: { value: DataArrayTexture };
  /** 256 x 1: for each slot, `(layer, width mm, height mm, turned)`. */
  slotTable: { value: DataTexture };
}

/**
 * The textures the renderer draws with: one array texture with a layer for each library pattern in
 * use, and a small table that maps a *slot* to a layer, the size of one repeat and the quarter turn.
 * A slot belongs to a textured material, so editing its size or turn rewrites one table entry and
 * nothing else; faces carry only the slot in their vertex data.
 *
 * Pure bookkeeping over three.js texture objects: it never touches a renderer, so it runs in tests.
 * A layer is generated the first time a material needs its pattern.
 */
export class TextureLibrary {
  readonly uniforms: TextureUniforms;
  private readonly layerSize: number;
  private capacity = 0;
  private data = new Uint8Array(0);
  private readonly layerOf = new Map<string, number>();
  /** The slot of each textured material, by material id. */
  private readonly slotOf = new Map<string, number>();
  private readonly table = new Float32Array(MAX_SLOTS * 4);

  constructor(layerSize = LAYER_SIZE) {
    this.layerSize = layerSize;
    const slotTable = new DataTexture(this.table, MAX_SLOTS, 1, RGBAFormat, FloatType);
    slotTable.minFilter = slotTable.magFilter = NearestFilter;
    slotTable.generateMipmaps = false;
    slotTable.needsUpdate = true;
    // Until a pattern is used the array is one transparent layer, so a shader that samples it finds something.
    this.uniforms = { textureArray: { value: this.makeArray(1) }, slotTable: { value: slotTable } };
    // Slot 0 is "no texture": its entry is a valid layer and size, so a shader may read it harmlessly.
    this.table.set([0, 1, 1, 0], 0);
  }

  /** How many layers have a pattern in them. */
  get layers(): number {
    return this.layerOf.size;
  }

  /** How many layers the array has room for. */
  get layerCapacity(): number {
    return this.capacity;
  }

  /** How many materials have a slot. */
  get slots(): number {
    return this.slotOf.size;
  }

  /**
   * The slot of a material's texture, or 0 when it has none to draw: no texture, an image texture
   * (stored, not drawn), a pattern this version does not know, or no free slot. Gives the material a
   * slot the first time, generates its pattern's layer if no material has used it yet, and brings the
   * table entry up to date with the material's size and turn.
   */
  slotFor(material: Material): number {
    const texture = material.texture;
    if (!texture || !isPatternTexture(texture)) return 0;
    const layer = this.layerFor(texture.pattern);
    if (layer < 0) return 0;
    let slot = this.slotOf.get(material.id);
    if (slot === undefined) {
      slot = this.freeSlot();
      if (slot === 0) return 0;
      this.slotOf.set(material.id, slot);
    }
    const entry = slot * 4;
    const turned = texture.turned ? 1 : 0;
    const t = this.table;
    if (
      t[entry] !== layer ||
      t[entry + 1] !== texture.width ||
      t[entry + 2] !== texture.height ||
      t[entry + 3] !== turned
    ) {
      t[entry] = layer;
      t[entry + 1] = texture.width;
      t[entry + 2] = texture.height;
      t[entry + 3] = turned;
      this.uniforms.slotTable.value.needsUpdate = true;
    }
    return slot;
  }

  /**
   * Frees the slots of materials that no longer have a texture to draw (deleted, or the texture removed),
   * so their slots can be given to others. Call it before faces are built again.
   */
  release(materials: ReadonlyMap<string, Material>): void {
    for (const id of [...this.slotOf.keys()]) {
      const texture = materials.get(id)?.texture;
      if (texture && isPatternTexture(texture)) continue;
      this.slotOf.delete(id);
    }
  }

  /** Frees the textures on the GPU. */
  dispose(): void {
    this.uniforms.textureArray.value.dispose();
    this.uniforms.slotTable.value.dispose();
  }

  private freeSlot(): number {
    const used = new Set(this.slotOf.values());
    for (let slot = 1; slot < MAX_SLOTS; slot++) if (!used.has(slot)) return slot;
    return 0;
  }

  /** The layer holding a pattern, generated now if it is not there yet; -1 for a pattern this version does not have. */
  private layerFor(pattern: string): number {
    const known = this.layerOf.get(pattern);
    if (known !== undefined) return known;
    const pixels = generate(pattern, this.layerSize);
    if (!pixels) return -1;
    const layer = this.layerOf.size;
    if (layer >= this.capacity) this.grow(Math.max(INITIAL_LAYERS, this.capacity * 2));
    this.data.set(pixels, layer * this.layerBytes);
    this.layerOf.set(pattern, layer);
    const array = this.uniforms.textureArray.value;
    array.addLayerUpdate(layer);
    array.needsUpdate = true;
    return layer;
  }

  private get layerBytes(): number {
    return this.layerSize * this.layerSize * 4;
  }

  /** A bigger array (three.js cannot change the depth of one it has uploaded), holding the layers so far. */
  private grow(capacity: number): void {
    const data = new Uint8Array(capacity * this.layerBytes);
    data.set(this.data);
    this.data = data;
    this.capacity = capacity;
    const old = this.uniforms.textureArray.value;
    const array = this.makeArray(capacity);
    for (let layer = 0; layer < this.layerOf.size; layer++) array.addLayerUpdate(layer);
    this.uniforms.textureArray.value = array;
    old.dispose();
  }

  private makeArray(depth: number): DataArrayTexture {
    const size = this.capacity ? this.layerSize : 1;
    const array = new DataArrayTexture(this.capacity ? this.data : new Uint8Array(4), size, size, depth);
    array.format = RGBAFormat;
    array.type = UnsignedByteType;
    // The generated bytes are sRGB, as a painter picks colours: the GPU decodes them for the lighting.
    array.colorSpace = SRGBColorSpace;
    array.wrapS = array.wrapT = RepeatWrapping;
    array.magFilter = LinearFilter;
    array.minFilter = LinearMipmapLinearFilter;
    array.generateMipmaps = true;
    array.anisotropy = 8;
    array.needsUpdate = true;
    return array;
  }
}
