import { textureInfo } from '../../textures/catalogue';
import { freeName, parseImageDataUrl } from '../../textures/imageFile';
import type { Entities } from '../Entities';
import { type ImageTexture, type Material, type Texture, isPatternTexture } from '../Material';

/** The colour of a material made for a library texture: white leaves the texture as it is. */
export const TEXTURE_TINT = '#ffffff';

/**
 * The model's material that has a library texture at its default size and no quarter turn, if it has
 * one. A white, opaque one is preferred, so that a tinted or translucent copy of a texture does not
 * take the place of the plain one.
 */
export function findTextureMaterial(materials: ReadonlyMap<string, Material>, pattern: string): Material | undefined {
  const info = textureInfo(pattern);
  if (!info) return undefined;
  const matches = [...materials.values()].filter((m) => {
    const t = m.texture;
    return (
      t &&
      isPatternTexture(t) &&
      t.pattern === pattern &&
      t.width === info.width &&
      t.height === info.height &&
      !t.turned
    );
  });
  return matches.find((m) => m.color.toLowerCase() === TEXTURE_TINT && m.opacity === 1) ?? matches[0];
}

/**
 * The id of the model's material for a library texture (see `findTextureMaterial`), adding one named
 * after the texture, with a white colour, when there is none. Undefined for a pattern this version
 * does not have. Adding is the only change, so it is one undo step.
 */
export function ensureTextureMaterial(entities: Entities, pattern: string): string | undefined {
  const info = textureInfo(pattern);
  if (!info) return undefined;
  const existing = findTextureMaterial(entities.registry.materials, pattern);
  if (existing) return existing.id;
  const material = entities.addMaterial(info.name, TEXTURE_TINT);
  entities.updateMaterial(material.id, { texture: { pattern, width: info.width, height: info.height } });
  return material.id;
}

/** What an imported image gives the model: its name, the stored picture and its first real-world size. */
export interface ImageMaterialSpec {
  name: string;
  /** The image as a data URL. */
  image: string;
  /** Size of one repeat (mm). */
  width: number;
  height: number;
  /** The image's average colour, `#rrggbb`. */
  average?: string;
  /** The group it is filed under, if any. */
  group?: string;
}

/**
 * Adds a white, opaque material whose texture is an imported image, and returns its id. Adding is the
 * only change, so inside one `history.run` it is one undo step. The caller picks the name (see
 * `freeName`), so two imports of one file stay apart.
 */
export function addImageMaterial(entities: Entities, spec: ImageMaterialSpec): string {
  const material = entities.addMaterial(spec.name, TEXTURE_TINT);
  const texture: ImageTexture = { image: spec.image, width: spec.width, height: spec.height };
  if (spec.average !== undefined) texture.average = spec.average;
  entities.updateMaterial(material.id, { texture, ...(spec.group !== undefined && { group: spec.group }) });
  return material.id;
}

/**
 * Whether a texture can be kept in Textures: one that can be shown, a library pattern this version
 * has or a picture held as a PNG, JPEG or WebP data URL that is valid. A plain colour, a pattern this
 * version lacks and a picture that cannot be read are not.
 */
export function canSaveTexture(texture: Texture | undefined): texture is Texture {
  if (!texture) return false;
  return isPatternTexture(texture)
    ? textureInfo(texture.pattern) !== undefined
    : parseImageDataUrl(texture.image) !== null;
}

/** What a material looks like: its colour, opacity and texture. The name and id are not part of it. */
export type MaterialLook = Pick<Material, 'color' | 'opacity'> & { texture?: Texture };

/** Whether two textures are the same: the pattern or picture, the size and the turn. */
export function sameTexture(a: Texture | undefined, b: Texture | undefined): boolean {
  if (!a || !b) return a === b;
  if (a.width !== b.width || a.height !== b.height || (a.turned === true) !== (b.turned === true)) return false;
  if (isPatternTexture(a) || isPatternTexture(b))
    return isPatternTexture(a) && isPatternTexture(b) && a.pattern === b.pattern;
  // The average colour follows from the picture, so it is not compared; the cheap test of length first.
  return a.image.length === b.image.length && a.image === b.image;
}

/**
 * Whether two materials look the same: the same texture (pattern or picture, size and turn), colour
 * (case aside) and opacity. The name and the group are left out (they say what the material is called
 * and filed under, not what it looks like), so a copy added under another name is still found.
 */
export function sameLook(a: MaterialLook, b: MaterialLook): boolean {
  return (
    a.opacity === b.opacity && a.color.toLowerCase() === b.color.toLowerCase() && sameTexture(a.texture, b.texture)
  );
}

/** A material to be added to a model: its name, look and group. The group is not part of the look. */
export type MaterialSpec = MaterialLook & { name: string; group?: string };

/**
 * The id of the model's material that looks like `spec`, whatever it is named, adding one when there is
 * none: named as `spec` is, or when the model has that name, with the lowest free number after it. The
 * texture is copied, so the model and `spec` share no object. Adding is the only change, so inside one
 * `history.run` it is one undo step.
 */
export function ensureMaterialLike(entities: Entities, spec: MaterialSpec): string {
  const materials = entities.registry.materials;
  for (const material of materials.values()) if (sameLook(material, spec)) return material.id;
  const material = entities.addMaterial(
    freeName(
      spec.name,
      [...materials.values()].map((m) => m.name),
    ),
    spec.color,
    spec.opacity,
  );
  if (spec.texture) entities.updateMaterial(material.id, { texture: structuredClone(spec.texture) });
  if (spec.group) entities.updateMaterial(material.id, { group: spec.group });
  return material.id;
}

/**
 * Why an edit of a material cannot be made, or null when it can: for now, a texture whose size is not
 * above zero. The value in the model stays as it was.
 */
export function materialEditError(patch: { texture?: { width: number; height: number } }): string | null {
  const t = patch.texture;
  if (t && !(t.width > 0 && t.height > 0 && Number.isFinite(t.width) && Number.isFinite(t.height)))
    return 'The size of a texture must be above zero.';
  return null;
}
