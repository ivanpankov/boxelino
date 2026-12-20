import type { History } from '../commands/History';
import type { Model } from '../core/Model';
import { canSaveTexture, ensureMaterialLike } from '../core/ops/textureMaterial';
import type { NameClash, SavedEntry, SavedTextures } from './SavedTextures';
import type { PaintState } from './PaintState';

/**
 * What the flows of My Textures need from the app besides the collection: a short message that is
 * announced, a message the person must read, two questions, and the list to choose textures from.
 */
export interface SavedTextureDeps {
  textures: SavedTextures;
  /** A short message beside the status text, announced to assistive technology. */
  flash(message: string): void;
  /** Tells the person why something was not done. */
  message(text: string): Promise<void>;
  /** A yes / no question; false for No, Esc and a click outside. */
  confirm(text: string): Promise<boolean>;
  /** What to do when another saved texture has the name; Esc and a click outside are `'cancel'`. */
  askNameClash(name: string): Promise<NameClash>;
  /** Shows the saved textures with a checkbox each; resolves to the ids ticked, or null when cancelled. */
  chooseToRemove(entries: readonly SavedEntry[]): Promise<string[] | null>;
}

const plural = (n: number) => (n === 1 ? 'texture' : 'textures');

/**
 * Save to My Textures: keeps a copy of the model's material `id` as it is now, then says so. It touches
 * only the collection: not the model, the undo history or the unsaved marker. A material with no
 * texture that can be shown is not saved (the panel does not offer it). When storage refuses, a message
 * says so and nothing is kept.
 */
export async function saveMaterialToMyTextures(
  model: Model,
  id: string,
  { textures, flash, message, askNameClash }: SavedTextureDeps,
): Promise<void> {
  const material = model.registry.materials.get(id);
  if (!material || !canSaveTexture(material.texture)) return;
  const { name, color, opacity, texture } = material;
  let result: Awaited<ReturnType<SavedTextures['save']>>;
  try {
    result = await textures.save({ name, color, opacity, texture }, askNameClash);
  } catch {
    await message(`“${name}” could not be saved to My Textures. There may be no room left, or storage may be blocked.`);
    return;
  }
  if (result.status === 'already') flash(`“${result.entry.material.name}” is already in My Textures.`);
  else if (result.status === 'replaced') flash(`Replaced “${result.entry.material.name}” in My Textures.`);
  else if (result.status === 'saved') flash(`Saved “${result.entry.material.name}” to My Textures.`);
}

/**
 * Choosing a saved texture: makes current the model's material that looks the same, or adds a copy as
 * one undo step and makes that current. Does nothing but say so when another tab has removed it since.
 */
export function chooseSavedTexture(
  history: History,
  paint: PaintState,
  { textures, flash }: Pick<SavedTextureDeps, 'textures' | 'flash'>,
  id: string,
): void {
  const entry = textures.list().find((e) => e.id === id);
  if (!entry) {
    flash('That texture is no longer in My Textures.');
    return;
  }
  let chosen = '';
  history.run('Add Texture Material', (entities) => {
    chosen = ensureMaterialLike(entities, entry.material);
  });
  paint.current = chosen;
}

/**
 * Remove Textures…: reads My Textures again, lets the person tick the ones to remove, asks once more
 * naming how many, and removes exactly those. Cancelling at either point removes nothing. Models are
 * never touched, as they hold their own copies. A texture that cannot be removed stays, and a message
 * says how many.
 */
export async function removeSavedTextures({
  textures,
  flash,
  message,
  confirm,
  chooseToRemove,
}: SavedTextureDeps): Promise<void> {
  await textures.load();
  const entries = textures.list();
  if (entries.length === 0) return;
  const chosen = await chooseToRemove(entries);
  const known = new Set(entries.map((e) => e.id));
  const ids = (chosen ?? []).filter((id) => known.has(id));
  if (ids.length === 0) return;
  const n = ids.length;
  const them = n === 1 ? 'it' : 'them';
  if (!(await confirm(`Remove ${n} ${plural(n)} from My Textures? Models that use ${them} keep their own copy.`))) return;
  const { removed, failed } = await textures.remove(ids);
  if (removed.length > 0) flash(`Removed ${removed.length} ${plural(removed.length)} from My Textures.`);
  if (failed.length > 0)
    await message(`${failed.length} ${plural(failed.length)} could not be removed from My Textures. Nothing else was changed.`);
}
