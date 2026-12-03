import type { Style } from '../render/Style';
import type { Sun } from '../render/sun';

/** A saved camera: where it looks from, and the projection. */
export interface SceneCamera {
  target: [number, number, number];
  yaw: number;
  elevation: number;
  distance: number;
  mode: 'perspective' | 'parallel';
}

/**
 * A saved view: camera and projection, style, hidden tags, active section planes and
 * sun. Plain data, kept in the model's registry so adding, editing and reordering scenes undo.
 */
export interface Scene {
  id: number;
  name: string;
  camera: SceneCamera;
  style: Style;
  /** Tags hidden when the scene was saved; every other tag is shown when it is applied. */
  hiddenTags: number[];
  /**
   * The active section plane of each container that had one, by container path (group and
   * instance ids from the root). Every other plane is inactive when the scene is applied.
   */
  sections: { path: number[]; id: number }[];
  sun: Sun;
}

export function cloneScene(scene: Scene): Scene {
  return structuredClone(scene);
}
