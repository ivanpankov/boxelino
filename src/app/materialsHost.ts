import type { History } from '../commands/History';
import type { Model } from '../core/Model';
import { materialEditError } from '../core/ops/textureMaterial';
import type { MaterialsHost } from '../ui/panels/MaterialsPanel';
import { groupSuggestions, listMaterials, listTextures } from '../ui/panels/viewModels';
import type { UnitSettings } from '../units/UnitSettings';
import { type ImageImportDeps, importImageTexture } from './imageImport';
import type { PaintState } from './PaintState';
import {
  type SavedTextureDeps,
  chooseSavedTexture,
  getPublicTextures,
  importTexturesFromFile,
  removeSavedTextures,
  saveMaterialToTextures,
} from './savedTextureFlows';

/**
 * What the Materials panel does to the model: every change is one undo step, and the material it
 * leaves current is the one the Paint Bucket paints with.
 */
export function materialsHost(
  model: Model,
  history: History,
  paint: PaintState,
  units: Pick<UnitSettings, 'format' | 'parse'>,
  images: Pick<ImageImportDeps, 'platform' | 'codec' | 'askImportOptions' | 'message'>,
  saved: SavedTextureDeps,
  /** Draws a material in a colour being tried on it, or in its own with null (`ModelRenderer.previewMaterialColor`). */
  drawColor: (id: string, color: string | null) => void,
): MaterialsHost {
  /** The groups in use by the list and by the model's materials, with the known ones: what a Group field suggests. */
  const groups = (): string[] =>
    groupSuggestions([
      ...saved.textures.list().map((e) => e.material.group),
      ...[...model.registry.materials.values()].map((m) => m.group),
    ]);
  return {
    format: (mm) => units.format(mm),
    parse: (text) => units.parse(text),
    materials: (inModelOnly) => listMaterials(model, paint.current, inModelOnly),
    select: (id) => {
      paint.current = id;
    },
    add: () => {
      let created = '';
      const n = model.registry.materials.size + 1;
      history.run('New Material', (entities) => {
        created = entities.addMaterial(`Material ${n}`, '#c8c8c8').id;
      });
      if (created) paint.current = created;
    },
    duplicate: (id) => {
      const source = model.registry.materials.get(id);
      if (!source) return;
      let created = '';
      history.run('Duplicate Material', (entities) => {
        const copy = entities.addMaterial(`${source.name} copy`, source.color, source.opacity);
        if (source.texture) entities.updateMaterial(copy.id, { texture: structuredClone(source.texture) });
        if (source.group) entities.updateMaterial(copy.id, { group: source.group });
        created = copy.id;
      });
      if (created) paint.current = created;
    },
    remove: (id) => void history.run('Delete Material', (entities) => entities.removeMaterial(id)),
    update: (id, patch) => {
      const refused = materialEditError(patch);
      if (refused) return refused;
      history.run('Edit Material', (entities) => entities.updateMaterial(id, patch));
      return null;
    },
    previewColor: (id, color) => drawColor(id, color),
    importImage: () =>
      importImageTexture(model, history, paint, {
        ...images,
        textures: saved.textures,
        groups,
        units,
        flash: saved.flash,
      }),
    textures: () => listTextures(saved.textures.list(), model.registry.materials.get(paint.current ?? '')),
    loadTextures: () => saved.textures.load(),
    chooseTexture: (id) => chooseSavedTexture(history, paint, saved, id),
    saveMaterial: (id) => saveMaterialToTextures(model, id, saved),
    removeSaved: () => removeSavedTextures(saved),
    importFromFile: () => importTexturesFromFile(saved),
    getTextures: () => getPublicTextures(saved),
    groups,
  };
}
