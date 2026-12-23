import { type Material, type Texture, isPatternTexture } from '../core/Material';
import { normaliseGroup } from '../core/textureGroups';
import { parseImageDataUrl } from '../textures/imageFile';
import { FormatError, checkMaterial } from './format';

/** The marker in a saved texture's text, so that it is not mistaken for a model. */
export const SAVED_TEXTURE_FORMAT = 'boxelino-texture';
/** The newest layout this version reads and writes. */
export const SAVED_TEXTURE_VERSION = 1;

/** A material as it is kept: everything but the model's id for it. It always has a texture, and may have a group. */
export type SavedMaterial = Omit<Material, 'id' | 'texture'> & { texture: Texture };

/** One texture of the Textures list: the material and when it was first saved (`Date.now()`). */
export interface SavedTexture {
  savedAt: number;
  material: SavedMaterial;
}

/** A copy that holds only the fields a texture has, so nothing else a file carries is kept or written. */
export function cleanTexture(texture: Texture): Texture {
  const common = {
    width: texture.width,
    height: texture.height,
    ...(texture.turned === true && { turned: true as const }),
  };
  if (isPatternTexture(texture)) return { pattern: texture.pattern, ...common };
  return { image: texture.image, ...common, ...(texture.average !== undefined && { average: texture.average }) };
}

/** The text a saved texture is kept as: JSON, the same every time for the same texture. */
export function writeSavedTexture({ savedAt, material }: SavedTexture): string {
  return JSON.stringify({
    format: SAVED_TEXTURE_FORMAT,
    version: SAVED_TEXTURE_VERSION,
    savedAt,
    material: {
      name: material.name,
      color: material.color,
      opacity: material.opacity,
      ...(material.group !== undefined && { group: material.group }),
      texture: cleanTexture(material.texture),
    },
  });
}

/**
 * The saved texture in `text`, or null when it is not one this version can use: damaged text, another
 * format, a newer version, a material that does not pass the checks a `.boxe` file's materials do, no
 * texture, or a picture that is not a PNG, JPEG or WebP data URL (so nothing stored can name an address
 * to load). The caller leaves such an entry where it is, for a version that can read it.
 */
export function readSavedTexture(text: string): SavedTexture | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(data) || data.format !== SAVED_TEXTURE_FORMAT) return null;
  if (
    !Number.isInteger(data.version) ||
    (data.version as number) < 1 ||
    (data.version as number) > SAVED_TEXTURE_VERSION
  )
    return null;
  if (typeof data.savedAt !== 'number' || !Number.isFinite(data.savedAt)) return null;
  const material = data.material;
  if (!isRecord(material) || material.texture === undefined) return null;
  try {
    checkMaterial(material, 'material');
  } catch (error) {
    if (error instanceof FormatError) return null;
    throw error;
  }
  const texture = material.texture as Texture;
  if (!isPatternTexture(texture) && !parseImageDataUrl(texture.image)) return null;
  const group = typeof material.group === 'string' ? normaliseGroup(material.group) : undefined;
  return {
    savedAt: data.savedAt,
    material: {
      name: material.name as string,
      color: material.color as string,
      opacity: material.opacity as number,
      ...(group !== undefined && { group }),
      texture: cleanTexture(texture),
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
