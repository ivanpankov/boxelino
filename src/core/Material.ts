/**
 * A texture drawn from the library: a pattern the program generates, and how big one repeat is in
 * the model. The id is an opaque string, so a file from a newer version with a pattern this one
 * does not know still opens (the material then draws its colour).
 */
export interface PatternTexture {
  /** The library id of the pattern (`src/textures/catalogue.ts`). */
  pattern: string;
  /** Real-world size of one repeat (mm). */
  width: number;
  height: number;
  /** A quarter turn of the pattern on every face, to run boards the other way. */
  turned?: true;
}

/** A texture from an image the person imported: kept in the model and saved with it. */
export interface ImageTexture {
  /** The image as a data URL, so it travels inside the file. */
  image: string;
  /** Real-world size of one repeat of the image (mm). */
  width: number;
  height: number;
  /** A quarter turn of the image on every face. */
  turned?: true;
  /** The image's average colour, `#rrggbb`: its swatch before it is read, and its colour in export. */
  average?: string;
}

export type Texture = PatternTexture | ImageTexture;

/** True for a texture drawn from the library, false for one from an image. */
export function isPatternTexture(texture: Texture): texture is PatternTexture {
  return 'pattern' in texture;
}

/** A face material: a colour with optional transparency and texture. */
export interface Material {
  /** Stable string id; generated, never reused. */
  id: string;
  name: string;
  /** `#rrggbb`. */
  color: string;
  /** 1 is opaque. */
  opacity: number;
  texture?: Texture;
  /**
   * What kind of material it is, such as Wood or a name the person typed (`core/textureGroups.ts`).
   * It names the material, not its pixels, so two materials that look the same may differ in it.
   */
  group?: string;
}

/** The palette every new model starts with (ids `m1`…). */
export const DEFAULT_MATERIALS: readonly Omit<Material, 'id'>[] = [
  { name: 'White', color: '#f5f5f2', opacity: 1 },
  { name: 'Light Gray', color: '#c9ccd1', opacity: 1 },
  { name: 'Dark Gray', color: '#5b6068', opacity: 1 },
  { name: 'Black', color: '#1c1e22', opacity: 1 },
  { name: 'Red', color: '#c0392b', opacity: 1 },
  { name: 'Orange', color: '#e08a2e', opacity: 1 },
  { name: 'Yellow', color: '#e6c84a', opacity: 1 },
  { name: 'Green', color: '#4f9d57', opacity: 1 },
  { name: 'Blue', color: '#3a6fb5', opacity: 1 },
  { name: 'Brick', color: '#9c4a3a', opacity: 1 },
  { name: 'Wood', color: '#b98954', opacity: 1 },
  { name: 'Glass', color: '#9fd1e6', opacity: 0.4 },
];

/** Parses `#rrggbb` into 0–1 channels. Falls back to white for anything else. */
export function parseColor(color: string): [number, number, number] {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!m) return [1, 1, 1];
  return [parseInt(m[1]!, 16) / 255, parseInt(m[2]!, 16) / 255, parseInt(m[3]!, 16) / 255];
}

/**
 * The material a face side is drawn with: its own if it has one that still exists,
 * otherwise the one passed down by the nearest painted group or instance, otherwise none
 * (the default look). This is what the renderer shows and what export needs.
 */
export function effectiveMaterial(
  materials: ReadonlyMap<string, Material>,
  own: string | undefined,
  inherited: string | undefined,
): Material | undefined {
  return (own && materials.get(own)) || (inherited && materials.get(inherited)) || undefined;
}
