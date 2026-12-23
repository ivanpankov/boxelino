import { type Texture, isPatternTexture } from '../core/Material';
import { canSaveTexture } from '../core/ops/textureMaterial';
import { normaliseGroup } from '../core/textureGroups';
import { textureInfo } from '../textures/catalogue';
import { MAX_IMAGE_BYTES, checkImage, parseImageDataUrl } from '../textures/imageFile';
import { FORMAT, FormatError, VERSION, checkMaterial } from './format';
import { type SavedMaterial, cleanTexture } from './savedTextureFormat';

/** What a `.boxe` file offers to the Textures list. */
export interface TextureFileContents {
  /** The materials with a texture that can be shown, in the file's order. */
  textures: SavedMaterial[];
  /** How many materials had a texture that could not be used: damaged, unreadable or over the limits. */
  leftOut: number;
}

/** The longest a base64 picture of `MAX_IMAGE_BYTES` can be: longer ones are refused before they are decoded. */
const MAX_IMAGE_TEXT = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 64;

/**
 * The textures of the `.boxe` file `text` (named `name`, for the messages), without building its model:
 * only the file's marker, its version and its materials are read, so a building with three textures
 * offers three, and a file whose geometry is damaged still offers its textures. Plain colours are not
 * offered and not counted. A material whose fields are invalid, whose pattern this version lacks, or
 * whose picture is not a PNG, JPEG or WebP data URL (so no address is ever followed), is over 20 MB or
 * is more than 16384 px a side, is left out and counted. A built-in pattern with no group gets the one
 * it had in the library. Throws a `FormatError` that names the file when it is not a Boxelino file, is
 * damaged or was made by a newer version.
 */
export function readTextureFile(text: string, name: string): TextureFileContents {
  const refuse = (why: string): never => {
    throw new FormatError(`"${name}" ${why}`);
  };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return refuse('is not a Boxelino file (it is not valid JSON).');
  }
  if (!isRecord(data) || data.format !== FORMAT) return refuse('is not a Boxelino file.');
  const version = data.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0)
    return refuse('has no valid version number.');
  if (version > VERSION)
    return refuse(
      `was made by a newer version of Boxelino (file version ${version}, this one reads up to ${VERSION}).`,
    );
  if (!Array.isArray(data.materials)) return refuse('is damaged: it has no list of materials.');

  const textures: SavedMaterial[] = [];
  let leftOut = 0;
  for (const material of data.materials) {
    if (!isRecord(material)) {
      leftOut++;
      continue;
    }
    if (material.texture === undefined) {
      // A plain colour, or one that is not a material at all: only a texture is worth counting.
      continue;
    }
    const saved = usable(material);
    if (saved) textures.push(saved);
    else leftOut++;
  }
  return { textures, leftOut };
}

/** The material as the list keeps it, or null when its texture cannot be used. */
function usable(material: Record<string, unknown>): SavedMaterial | null {
  try {
    checkMaterial(material, 'material');
  } catch (error) {
    if (error instanceof FormatError) return null;
    throw error;
  }
  const texture = material.texture as Texture;
  if (!canSaveTexture(texture) || !pictureWithinLimits(texture)) return null;
  const given = typeof material.group === 'string' ? normaliseGroup(material.group) : undefined;
  const group = given ?? (isPatternTexture(texture) ? textureInfo(texture.pattern)?.group : undefined);
  return {
    name: material.name as string,
    color: material.color as string,
    opacity: material.opacity as number,
    ...(group !== undefined && { group }),
    texture: cleanTexture(texture),
  };
}

/** Whether a picture is within the limits for imported images (20 MB, 16384 px a side). Patterns have none. */
function pictureWithinLimits(texture: Texture): boolean {
  if (isPatternTexture(texture)) return true;
  if (texture.image.length > MAX_IMAGE_TEXT) return false;
  const parsed = parseImageDataUrl(texture.image);
  return parsed !== null && checkImage('picture', parsed.bytes) === null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
