import type { History } from '../commands/History';
import type { Model } from '../core/Model';
import { addImageMaterial } from '../core/ops/textureMaterial';
import { IMAGE_FILTERS } from '../io/fileTypes';
import type { Platform } from '../io/platform/Platform';
import type { ImageCodec } from '../render/imageCodec';
import { averageColour, checkImage, freeName, imageBaseName, sniffImage, startSize } from '../textures/imageFile';
import type { PaintState } from './PaintState';

/** What importing an image texture needs from the app: the file picker, the canvas work and a message box. */
export interface ImageImportDeps {
  platform: Pick<Platform, 'openFile'>;
  codec: ImageCodec;
  /** Tells the person why nothing was added. */
  message(text: string): Promise<void>;
}

/**
 * Import Image…: asks for an image file, checks it (type, size, pixels) before decoding anything,
 * scales it to at most 1024 px upright onto white, stores it again as JPEG with its average colour,
 * and adds a white material named after the file as one undo step, which then becomes the current
 * one. Returns the new material's id, or null when the person cancelled or the file was refused (a
 * message says why; the model and the undo history are unchanged).
 */
export async function importImageTexture(
  model: Model,
  history: History,
  paint: PaintState,
  { platform, codec, message }: ImageImportDeps,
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
  let image: string;
  let size: { width: number; height: number };
  let average: string;
  try {
    const decoded = await codec.decode(opened.bytes, type);
    image = codec.encodeJpeg(decoded);
    size = startSize(decoded.width, decoded.height);
    average = averageColour(decoded.pixels);
  } catch {
    await message(`"${name}" could not be read as an image. It may be damaged.`);
    return null;
  }
  let created = '';
  history.run('Import Texture', (entities) => {
    const names = [...model.registry.materials.values()].map((m) => m.name);
    created = addImageMaterial(entities, { name: freeName(imageBaseName(name), names), image, ...size, average });
  });
  paint.current = created;
  return created;
}
