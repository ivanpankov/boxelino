import type { History } from '../commands/History';
import type { Model } from '../core/Model';
import { addImageMaterial } from '../core/ops/textureMaterial';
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

/** How an image is to be imported. */
export interface ImportOptions {
  /** How to make it seamless, or null to take it as it is. */
  seamless: SeamlessSettings | null;
}

/** What the person is asked about before an image is added. */
export interface ImportPrompt {
  fileName: string;
  /** False when the image is too small to be made seamless. */
  canSeamless: boolean;
  /** One repeat of the texture as `options` would make it. */
  preview(options: ImportOptions): DecodedImage;
}

/**
 * What importing an image texture needs from the app: the file picker, the canvas work, the question
 * how to import it and a message box.
 */
export interface ImageImportDeps {
  platform: Pick<Platform, 'openFile'>;
  codec: ImageCodec;
  /** Asks how to import the image; null when the person cancels. */
  askImportOptions(prompt: ImportPrompt): Promise<ImportOptions | null>;
  /** Tells the person why nothing was added. */
  message(text: string): Promise<void>;
}

/**
 * Import Image…: asks for an image file, checks it (type, size, pixels) before decoding anything, and
 * asks how to import it. The image, upright on white, or the seamless tile made from it is scaled to
 * at most 1024 px, stored again as JPEG with its average colour, and added as a white material named
 * after the file in one undo step, which then becomes the current one. Returns the new material's id,
 * or null when the person cancelled or the file was refused (a message says why); the model and the
 * undo history are then unchanged.
 */
export async function importImageTexture(
  model: Model,
  history: History,
  paint: PaintState,
  { platform, codec, askImportOptions, message }: ImageImportDeps,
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
  });
  if (!options) return null;

  let image: string;
  let size: { width: number; height: number };
  let average: string;
  try {
    // An image taken as it is comes from the file again: scaled once, not twice, it stays sharper.
    const stored = options.seamless
      ? codec.scale(makeSeamless(source, options.seamless), STORED_SIDE)
      : await codec.decode(opened.bytes, type, STORED_SIDE);
    image = codec.encodeJpeg(stored);
    size = startSize(stored.width, stored.height);
    average = averageColour(stored.pixels);
  } catch {
    return damaged();
  }
  let created = '';
  history.run('Import Texture', (entities) => {
    const names = [...model.registry.materials.values()].map((m) => m.name);
    created = addImageMaterial(entities, { name: freeName(imageBaseName(name), names), image, ...size, average });
  });
  paint.current = created;
  return created;
}
