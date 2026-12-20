import type { History } from '../commands/History';
import type { Model } from '../core/Model';
import { addImageMaterial, materialEditError } from '../core/ops/textureMaterial';
import { normaliseGroup } from '../core/textureGroups';
import { IMAGE_FILTERS } from '../io/fileTypes';
import type { Platform } from '../io/platform/Platform';
import type { DecodedImage, ImageCodec } from '../render/imageCodec';
import {
  SEAMLESS_SOURCE_SIDE,
  STORED_SIDE,
  averageColour,
  checkImage,
  freeName,
  imageBaseName,
  sniffImage,
  startSize,
} from '../textures/imageFile';
import { type SeamlessSettings, canMakeSeamless, makeSeamless } from '../textures/seamless';
import type { PaintState } from './PaintState';
import type { SavedTextures } from './SavedTextures';

/** The size of one repeat of a texture (mm). */
export interface TextureSize {
  width: number;
  height: number;
}

/** How an image is to be imported. */
export interface ImportOptions {
  /** How to make it seamless, or null to take it as it is. */
  seamless: SeamlessSettings | null;
  /** The group the texture is filed under, as typed (it is tidied here); none when missing or empty. */
  group?: string;
  /** The size of one repeat; missing, one metre on the longer side in the picture's proportion. */
  size?: TextureSize;
}

/**
 * The size of a repeat after one side was typed: the other side follows in the proportion of the tile
 * that will be stored (`aspect`, its height over its width), so the picture is never stretched.
 */
export function linkedSize(edited: 'width' | 'height', value: number, aspect: number): TextureSize {
  return edited === 'width' ? { width: value, height: value * aspect } : { width: value / aspect, height: value };
}

/** What the person is asked about before an image is added. */
export interface ImportPrompt {
  fileName: string;
  /** False when the image is too small to be made seamless. */
  canSeamless: boolean;
  /** One repeat of the texture as `options` would make it. */
  preview(options: ImportOptions): DecodedImage;
  /** The size one repeat starts at: 1 m on its longer side, in the picture's proportion. */
  startSize: TextureSize;
  /** The groups to suggest: the known ones and those in use. */
  groups: string[];
  /** A length in the display unit, and a length typed in it (null for text that is not one). */
  format(mm: number): string;
  parse(text: string): number | null;
}

/**
 * What importing an image texture needs from the app: the file picker, the canvas work, the question
 * how to import it and a message box.
 */
export interface ImageImportDeps {
  platform: Pick<Platform, 'openFile'>;
  codec: ImageCodec;
  /** The Textures list, which every imported image is added to as well as to the model. */
  textures: Pick<SavedTextures, 'addMany'>;
  /** The groups in use, to suggest. */
  groups(): string[];
  /** The display unit: formats a length and reads one typed. */
  units: { format(mm: number): string; parse(text: string): number | null };
  /** A short message that is announced. */
  flash(message: string): void;
  /** Asks how to import the image; null when the person cancels. */
  askImportOptions(prompt: ImportPrompt): Promise<ImportOptions | null>;
  /** Tells the person why something was not done. */
  message(text: string): Promise<void>;
}

/**
 * Import Image…: asks for an image file, checks it (type, size, pixels) before decoding anything, and
 * asks how to import it. The image, upright on white, or the seamless tile made from it is scaled to
 * at most 1024 px, stored again as JPEG with its average colour, and added as a white material named
 * after the file in one undo step, which then becomes the current one. Returns the new material's id,
 * or null when the person cancelled or the file was refused (a message says why); the model and the
 * undo history are then unchanged. The same texture, with the group and the size asked for, is added
 * to the Textures list; when that cannot be done the model keeps its material and a message says so.
 */
export async function importImageTexture(
  model: Model,
  history: History,
  paint: PaintState,
  { platform, codec, textures, groups, units, flash, askImportOptions, message }: ImageImportDeps,
): Promise<string | null> {
  const opened = await platform.openFile(IMAGE_FILTERS, { remember: false });
  if (!opened) return null;
  const name = opened.ref.name;
  const refused = checkImage(name, opened.bytes);
  if (refused) {
    await message(refused);
    return null;
  }
  const type = sniffImage(opened.bytes)!.type;
  const damaged = async (): Promise<null> => {
    await message(`"${name}" could not be read as an image. It may be damaged.`);
    return null;
  };

  let source: DecodedImage;
  try {
    source = await codec.decode(opened.bytes, type, SEAMLESS_SOURCE_SIDE);
  } catch {
    return damaged();
  }
  const options = await askImportOptions({
    fileName: name,
    canSeamless: canMakeSeamless(source.width, source.height),
    preview: ({ seamless }) => (seamless ? makeSeamless(source, seamless) : source),
    startSize: startSize(source.width, source.height),
    groups: groups(),
    // Called as methods: the real settings read their own state.
    format: (mm) => units.format(mm),
    parse: (text) => units.parse(text),
  });
  if (!options) return null;
  const badSize = options.size ? materialEditError({ texture: options.size }) : null;
  if (badSize) {
    await message(badSize);
    return null;
  }
  const group = options.group === undefined ? undefined : normaliseGroup(options.group, groups());

  let image: string;
  let size: { width: number; height: number };
  let average: string;
  try {
    // An image taken as it is comes from the file again: scaled once, not twice, it stays sharper.
    const stored = options.seamless
      ? codec.scale(makeSeamless(source, options.seamless), STORED_SIDE)
      : await codec.decode(opened.bytes, type, STORED_SIDE);
    image = codec.encodeJpeg(stored);
    size = options.size ?? startSize(stored.width, stored.height);
    average = averageColour(stored.pixels);
  } catch {
    return damaged();
  }
  let created = '';
  let materialName = '';
  history.run('Import Texture', (entities) => {
    const names = [...model.registry.materials.values()].map((m) => m.name);
    materialName = freeName(imageBaseName(name), names);
    created = addImageMaterial(entities, {
      name: materialName,
      image,
      width: size.width,
      height: size.height,
      average,
      ...(group !== undefined && { group }),
    });
  });
  paint.current = created;
  await addToList(textures, flash, message, {
    name: materialName,
    color: '#ffffff',
    opacity: 1,
    ...(group !== undefined && { group }),
    texture: { image, width: size.width, height: size.height, average },
  });
  return created;
}

/** Puts the imported texture in the Textures list, and says if it was already there or could not be added. */
async function addToList(
  textures: Pick<SavedTextures, 'addMany'>,
  flash: (message: string) => void,
  message: (text: string) => Promise<void>,
  material: Parameters<SavedTextures['addMany']>[0][number],
): Promise<void> {
  try {
    const result = await textures.addMany([material]);
    if (result.failed.length > 0) throw new Error('not stored');
    if (result.already.length > 0) flash(`“${material.name}” was already in Textures.`);
  } catch {
    await message(
      `“${material.name}” was added to the model but could not be added to Textures. There may be no room left, or storage may be blocked.`,
    );
  }
}
