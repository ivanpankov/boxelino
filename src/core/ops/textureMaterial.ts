import { textureInfo } from '../../textures/catalogue';
import type { Entities } from '../Entities';
import { type Material, isPatternTexture } from '../Material';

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
