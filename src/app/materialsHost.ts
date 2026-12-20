import type { History } from '../commands/History';
import type { Model } from '../core/Model';
import { ensureTextureMaterial, findTextureMaterial, materialEditError } from '../core/ops/textureMaterial';
import type { MaterialsHost } from '../ui/panels/MaterialsPanel';
import { listMaterials, listSavedTextures } from '../ui/panels/viewModels';
import type { UnitSettings } from '../units/UnitSettings';
import { type ImageImportDeps, importImageTexture } from './imageImport';
import type { PaintState } from './PaintState';
import {
  type SavedTextureDeps,
  chooseSavedTexture,
  removeSavedTextures,
  saveMaterialToMyTextures,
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
  images: ImageImportDeps,
  saved: SavedTextureDeps,
  /** Draws a material in a colour being tried on it, or in its own with null (`ModelRenderer.previewMaterialColor`). */
  drawColor: (id: string, color: string | null) => void,
): MaterialsHost {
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
    chooseTexture: (pattern) => {
      const existing = findTextureMaterial(model.registry.materials, pattern);
      if (existing) {
        paint.current = existing.id;
        return;
      }
      let created: string | undefined;
      history.run('Add Texture Material', (entities) => {
        created = ensureTextureMaterial(entities, pattern);
      });
      if (created) paint.current = created;
    },
    importImage: () => importImageTexture(model, history, paint, images),
    savedTextures: () => listSavedTextures(saved.textures.list(), model.registry.materials.get(paint.current ?? '')),
    loadSavedTextures: () => saved.textures.load(),
    chooseSaved: (id) => chooseSavedTexture(history, paint, saved, id),
    saveMaterial: (id) => saveMaterialToMyTextures(model, id, saved),
    removeSaved: () => removeSavedTextures(saved),
  };
}
