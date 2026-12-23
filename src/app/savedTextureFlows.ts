import type { History } from '../commands/History';
import type { Model } from '../core/Model';
import { canSaveTexture, ensureMaterialLike } from '../core/ops/textureMaterial';
import { FormatError } from '../io/format';
import type { SavedMaterial } from '../io/savedTextureFormat';
import { type TextureFileContents, readTextureFile } from '../io/textureFile';
import { sameLook } from '../core/ops/textureMaterial';
import type { NameClash, SavedEntry, SavedTextures } from './SavedTextures';
import type { PackChoice } from './getTextures';
import type { PaintState } from './PaintState';

/** A texture offered for adding, and whether the list has one that looks the same (it cannot be ticked then). */
export interface TextureOffer {
  material: SavedMaterial;
  alreadyThere: boolean;
}

/** What the person is shown to choose the textures to add. */
export interface AddRequest {
  /** The dialog's name, such as "Import from .boxe". */
  title: string;
  /** What is being offered: where the textures come from, and how many were left out. */
  note: string;
  offers: readonly TextureOffer[];
}

/**
 * What the flows of the Textures list need from the app besides the collection: a short message that
 * is announced, a message the person must read, two questions, and the lists to choose textures from.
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
  /** Asks for a `.boxe` file; resolves to its name and text, or null when the person cancels. */
  openTextureFile(): Promise<{ name: string; text: string } | null>;
  /**
   * Get Textures…: shows the public packs, downloads the one chosen and resolves to its textures, or to
   * null when the person cancels. Nothing is contacted before this is called.
   */
  choosePack(): Promise<PackChoice | null>;
  /** Shows textures to add with a checkbox each; resolves to the positions ticked in `offers`, or null when cancelled. */
  chooseToAdd(request: AddRequest): Promise<number[] | null>;
}

const plural = (n: number) => (n === 1 ? 'texture' : 'textures');

/**
 * Save to Textures: keeps a copy of the model's material `id` as it is now, then says so. It touches
 * only the collection: not the model, the undo history or the unsaved marker. A material with no
 * texture that can be shown is not saved (the panel does not offer it). When storage refuses, a message
 * says so and nothing is kept.
 */
export async function saveMaterialToTextures(
  model: Model,
  id: string,
  { textures, flash, message, askNameClash }: SavedTextureDeps,
): Promise<void> {
  const material = model.registry.materials.get(id);
  if (!material || !canSaveTexture(material.texture)) return;
  const { name, color, opacity, texture, group } = material;
  let result: Awaited<ReturnType<SavedTextures['save']>>;
  try {
    result = await textures.save(
      { name, color, opacity, texture, ...(group !== undefined && { group }) },
      askNameClash,
    );
  } catch {
    await message(`“${name}” could not be saved to Textures. There may be no room left, or storage may be blocked.`);
    return;
  }
  if (result.status === 'already') flash(`“${result.entry.material.name}” is already in Textures.`);
  else if (result.status === 'replaced') flash(`Replaced “${result.entry.material.name}” in Textures.`);
  else if (result.status === 'saved') flash(`Saved “${result.entry.material.name}” to Textures.`);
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
    flash('That texture is no longer in Textures.');
    return;
  }
  let chosen = '';
  history.run('Add Texture Material', (entities) => {
    chosen = ensureMaterialLike(entities, entry.material);
  });
  paint.current = chosen;
}

/**
 * Remove Textures…: reads the list again, lets the person tick the ones to remove, asks once more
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
  if (!(await confirm(`Remove ${n} ${plural(n)} from Textures? Models that use ${them} keep their own copy.`))) return;
  const { removed, failed } = await textures.remove(ids);
  if (removed.length > 0) flash(`Removed ${removed.length} ${plural(removed.length)} from Textures.`);
  if (failed.length > 0)
    await message(
      `${failed.length} ${plural(failed.length)} could not be removed from Textures. Nothing else was changed.`,
    );
}

/** What was done with the textures chosen: "Added 2 textures to Textures." and, when it applies, the rest. */
function addedMessage(added: number, failed: number): string {
  const done = `Added ${added} ${plural(added)} to Textures.`;
  if (failed === 0) return done;
  return `${done} ${failed} could not be added: there may be no room left, or storage may be blocked.`;
}

/**
 * Offers the textures of `contents` (from a file or a public pack named `source`), lets the person tick
 * the ones to add, and adds exactly those, without further questions. A texture that looks like one in
 * the list is shown as already there and cannot be ticked. It touches only the list: not the model,
 * the undo history, the unsaved marker or the recent files. Says how many were added and how many could
 * not be; cancelling adds nothing.
 */
export async function offerTextures(
  { textures, flash, message, chooseToAdd }: SavedTextureDeps,
  contents: TextureFileContents,
  source: string,
  title: string,
): Promise<void> {
  if (contents.textures.length === 0) {
    await message(
      contents.leftOut > 0
        ? `${source} has no textures that can be used. ${contents.leftOut} ${plural(contents.leftOut)} in it could not be read.`
        : `${source} has no textures.`,
    );
    return;
  }
  await textures.load();
  const there = textures.list();
  const offers = contents.textures.map((material): TextureOffer => ({
    material,
    alreadyThere: there.some((e) => sameLook(e.material, material)),
  }));
  const left =
    contents.leftOut > 0
      ? ` ${contents.leftOut} ${plural(contents.leftOut)} could not be used and ${contents.leftOut === 1 ? 'was' : 'were'} left out.`
      : '';
  const chosen = await chooseToAdd({
    title,
    note: `Tick the textures to add to Textures from ${source}.${left}`,
    offers,
  });
  const picked = [...new Set(chosen ?? [])]
    .filter((i) => i >= 0 && i < offers.length && !offers[i]!.alreadyThere)
    .sort((a, b) => a - b)
    .map((i) => offers[i]!.material);
  if (picked.length === 0) return;
  const result = await textures.addMany(picked);
  const failed = result.failed.length;
  if (failed > 0) await message(addedMessage(result.added.length, failed));
  else if (result.added.length > 0) flash(addedMessage(result.added.length, 0));
  else flash(`${picked.length === 1 ? 'That texture was' : 'Those textures were'} already in Textures.`);
}

/**
 * Import from .boxe…: asks for a `.boxe` file and offers its textures (see `offerTextures`). The file's
 * model is never built, so a whole building offers only its textures. A file that is not a Boxelino
 * file, is damaged or is from a newer version is refused with a message that names it.
 */
export async function importTexturesFromFile(deps: SavedTextureDeps): Promise<void> {
  const opened = await deps.openTextureFile();
  if (!opened) return;
  let contents: TextureFileContents;
  try {
    contents = readTextureFile(opened.text, opened.name);
  } catch (error) {
    if (!(error instanceof FormatError)) throw error;
    await deps.message(error.message);
    return;
  }
  await offerTextures(deps, contents, `“${opened.name}”`, 'Import from .boxe');
}

/**
 * Get Textures…: shows the public packs, downloads the one chosen, and offers its textures as those of a
 * file are (see `offerTextures`). Nothing is contacted until this runs. Cancelling at any step adds nothing.
 */
export async function getPublicTextures(deps: SavedTextureDeps): Promise<void> {
  const choice = await deps.choosePack();
  if (!choice) return;
  await offerTextures(deps, choice.contents, choice.source, 'Get Textures');
}
