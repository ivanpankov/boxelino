import { readTextureFile } from '../io/textureFile';
import type { StarterSource } from './SavedTextures';

/**
 * The textures a list starts with: eight pictures in `src/textures/starter.boxe`, made by
 * `npm run texture-packs`. The file is a chunk of its own, loaded the first time the list is used, so
 * it does not slow the start and the app needs no network connection to have it.
 */
export const loadStarterSet: StarterSource = async () => {
  const { default: text } = await import('../textures/starter.boxe?raw');
  return readTextureFile(text, 'starter.boxe').textures;
};
