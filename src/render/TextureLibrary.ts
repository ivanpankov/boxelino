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
import { isImageDataUrl } from '../textures/imageFile';
import type { ImageSource } from './imageCodec';

/** The size of one layer of the texture array: one repeat of a pattern, in pixels. */
export const LAYER_SIZE = 512;
/** Slot 0 means "no texture", so a table of 256 holds 255 textured materials. */
export const MAX_SLOTS = 256;
const INITIAL_LAYERS = 4;

/** The two uniforms every textured material shares (the same objects everywhere, so a change reaches all). */
export interface TextureUniforms {
  /** One layer per pattern in use. */
  textureArray: { value: DataArrayTexture };
  /** 256 x 1: for each slot, `(layer, width mm, height mm, flags)`; flags: bit 0 turned, bit 1 an image. */
  slotTable: { value: DataTexture };
}

/** The flags in a slot's fourth value. */
export const TURNED_FLAG = 1;
export const IMAGE_FLAG = 2;

export interface TextureLibraryOptions {
  /** Where image layers get their pixels from; without one, images stay at their average colour. */
  images?: ImageSource;
  /** Called when a layer was filled after the fact (an image was read), so the view draws again. */
  onUpdate?: () => void;
}

/** The layer key of a library pattern; an image's key is its data URL, which never starts like this. */
const patternKey = (pattern: string): string => `pattern:${pattern}`;

/** `#rrggbb` as bytes; white for anything else. */
function colourBytes(color: string | undefined): [number, number, number] {
  const m = color ? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color) : null;
  return m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] : [255, 255, 255];
}

/**
 * The textures the renderer draws with: one array texture with a layer for each library pattern and
 * each imported image in use, and a small table that maps a *slot* to a layer, the size of one repeat
 * and the quarter turn.
 * A slot belongs to a textured material, so editing its size or turn rewrites one table entry and
 * nothing else; faces carry only the slot in their vertex data.
 *
 * Pure bookkeeping over three.js texture objects: it never touches a renderer, so it runs in tests.
 * A pattern's layer is generated the first time a material needs it. An image's layer is taken at
 * once and filled with the image's average colour (white when unknown); the image is read through
 * the `ImageSource` and the layer overwritten when the pixels arrive, so faces are built only once.
 */
export class TextureLibrary {
  readonly uniforms: TextureUniforms;
  private readonly layerSize: number;
  private capacity = 0;
  private data = new Uint8Array(0);
  /** The layer of each pattern (`patternKey`) and image (its data URL) in use. */
  private readonly layerOf = new Map<string, number>();
  /** How many layers have ever been handed out: the next new one, when none is free. */
  private layerCount = 0;
  /** Layers of images no material uses any more, for the next image. */
  private readonly freeLayers: number[] = [];
  private readonly imageSource: ImageSource | undefined;
  private readonly onUpdate: () => void;
  /** The slot of each textured material, by material id. */
  private readonly slotOf = new Map<string, number>();
  private readonly table = new Float32Array(MAX_SLOTS * 4);

  constructor(layerSize = LAYER_SIZE, options: TextureLibraryOptions = {}) {
    this.layerSize = layerSize;
    this.imageSource = options.images;
    this.onUpdate = options.onUpdate ?? (() => {});
    const slotTable = new DataTexture(this.table, MAX_SLOTS, 1, RGBAFormat, FloatType);
    slotTable.minFilter = slotTable.magFilter = NearestFilter;
    slotTable.generateMipmaps = false;
    slotTable.needsUpdate = true;
    // Until a pattern is used the array is one transparent layer, so a shader that samples it finds something.
    this.uniforms = { textureArray: { value: this.makeArray(1) }, slotTable: { value: slotTable } };
    // Slot 0 is "no texture": its entry is a valid layer and size, so a shader may read it harmlessly.
    this.table.set([0, 1, 1, 0], 0);
  }

  /** How many layers hold a pattern or an image. */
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
   * The slot of a material's texture, or 0 when it has none to draw: no texture, an image that is not
   * a PNG, JPEG or WebP data URL, a pattern this version does not know, or no free slot. Gives the
   * material a slot the first time, takes its pattern's or image's layer if no material has used it
   * yet, and brings the table entry up to date with the material's size and turn.
   */
  slotFor(material: Material): number {
    const texture = material.texture;
    if (!texture) return 0;
    const isImage = !isPatternTexture(texture);
    const layer = isPatternTexture(texture)
      ? this.layerFor(texture.pattern)
      : isImageDataUrl(texture.image)
        ? this.imageLayerFor(texture.image, texture.average)
        : -1;
    if (layer < 0) return 0;
    let slot = this.slotOf.get(material.id);
    if (slot === undefined) {
      slot = this.freeSlot();
      if (slot === 0) return 0;
      this.slotOf.set(material.id, slot);
    }
    const entry = slot * 4;
    const flags = (texture.turned ? TURNED_FLAG : 0) | (isImage ? IMAGE_FLAG : 0);
    const t = this.table;
    if (
      t[entry] !== layer ||
      t[entry + 1] !== texture.width ||
      t[entry + 2] !== texture.height ||
      t[entry + 3] !== flags
    ) {
      t[entry] = layer;
      t[entry + 1] = texture.width;
      t[entry + 2] = texture.height;
      t[entry + 3] = flags;
      this.uniforms.slotTable.value.needsUpdate = true;
    }
    return slot;
  }

  /**
   * Frees the slots of materials that no longer have a texture to draw (deleted, or the texture removed),
   * so their slots can be given to others, and the layers of images no material has any more, for the
   * next image. (Pattern layers stay: they are few and cheap to keep.) Call it before faces are built again.
   */
  release(materials: ReadonlyMap<string, Material>): void {
    const imagesInUse = new Set<string>();
    for (const material of materials.values()) {
      const texture = material.texture;
      if (texture && !isPatternTexture(texture)) imagesInUse.add(texture.image);
    }
    for (const id of [...this.slotOf.keys()]) {
      const texture = materials.get(id)?.texture;
      if (texture && (isPatternTexture(texture) || isImageDataUrl(texture.image))) continue;
      this.slotOf.delete(id);
    }
    for (const [key, layer] of [...this.layerOf]) {
      if (key.startsWith('pattern:') || imagesInUse.has(key)) continue;
      this.layerOf.delete(key);
      this.freeLayers.push(layer);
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
    const key = patternKey(pattern);
    const known = this.layerOf.get(key);
    if (known !== undefined) return known;
    const pixels = generate(pattern, this.layerSize);
    if (!pixels) return -1;
    const layer = this.takeLayer();
    this.layerOf.set(key, layer);
    this.writeLayer(layer, pixels);
    return layer;
  }

  /**
   * The layer holding an image, taken now if no material has used it yet: filled with its average
   * colour at once, then with the image itself when it has been read (white when it cannot be, so
   * the face shows the material's colour).
   */
  private imageLayerFor(image: string, average: string | undefined): number {
    const known = this.layerOf.get(image);
    if (known !== undefined) return known;
    const layer = this.takeLayer();
    this.layerOf.set(image, layer);
    const [r, g, b] = colourBytes(average);
    const fill = new Uint8Array(this.layerBytes);
    for (let i = 0; i < fill.length; i += 4) {
      fill[i] = r;
      fill[i + 1] = g;
      fill[i + 2] = b;
      fill[i + 3] = 255;
    }
    this.writeLayer(layer, fill);
    if (this.imageSource) void this.readImage(image, layer, this.imageSource);
    return layer;
  }

  private async readImage(image: string, layer: number, source: ImageSource): Promise<void> {
    const size = this.layerSize;
    let pixels: Uint8ClampedArray | null = null;
    try {
      pixels = await source.decodeDataUrl(image, size, size);
    } catch {
      pixels = null;
    }
    // The layer may have been freed, and given to another image, while the image was being read.
    if (this.layerOf.get(image) !== layer) return;
    const rows = new Uint8Array(this.layerBytes).fill(255);
    if (pixels && pixels.length === rows.length) {
      // The image's top row goes last: row 0 of a layer is v = 0, and the top of an image is at v = 1.
      const stride = size * 4;
      for (let y = 0; y < size; y++) rows.set(pixels.subarray(y * stride, (y + 1) * stride), (size - 1 - y) * stride);
    }
    this.writeLayer(layer, rows);
    this.onUpdate();
  }

  /** A free layer (one an image left), or a new one at the end, growing the array when it is full. */
  private takeLayer(): number {
    const free = this.freeLayers.pop();
    if (free !== undefined) return free;
    const layer = this.layerCount++;
    if (layer >= this.capacity) this.grow(Math.max(INITIAL_LAYERS, this.capacity * 2));
    return layer;
  }

  /** Puts a layer's pixels in the array and marks the layer for upload. */
  private writeLayer(layer: number, pixels: ArrayLike<number>): void {
    this.data.set(pixels, layer * this.layerBytes);
    const array = this.uniforms.textureArray.value;
    array.addLayerUpdate(layer);
    array.needsUpdate = true;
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
    for (let layer = 0; layer < this.layerCount; layer++) array.addLayerUpdate(layer);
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
