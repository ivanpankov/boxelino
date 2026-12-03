import type { Matrix4 } from 'three';
import type { Entities } from '../core/Entities';

/**
 * The most faces a live preview redraws. Above it a tool draws its outline preview in the overlay
 * instead. Groups and instances do not count: they move by a matrix. To be tuned on the reference
 * machine.
 */
export const PREVIEW_FACE_LIMIT = 20_000;

/**
 * What a live edit preview draws, in the edited container's space. The model is not changed: the
 * display stops drawing the hidden geometry and draws the parts and nodes instead.
 */
export interface PreviewSpec {
  /** Faces and edges of the edited container not drawn while the preview shows. */
  hiddenFaces?: Iterable<number>;
  hiddenEdges?: Iterable<number>;
  /**
   * Geometry drawn in place of the hidden geometry: each a scratch container (`copyRegion`, which
   * keeps ids, so selection colours carry over) placed by a matrix (identity when absent).
   */
  parts?: readonly { entities: Entities; matrix?: Matrix4 }[];
  /**
   * Groups and instances of the edited container, by id, drawn with `matrix` in front of their own
   * transform: moved, or with `copy`, drawn a second time there and left in place.
   */
  nodes?: readonly { id: number; matrix: Matrix4; copy?: boolean }[];
}

/**
 * The display's live edit preview. One preview shows at a time. A tool shows it while previewing and
 * clears it when it commits (after the commit, in the same handler) or is cancelled. Preview geometry
 * is never picked. A model change while a preview shows clears it, as its ids may be stale, and sets
 * `stale`: the tool shows it again from the model.
 */
export interface EditPreview {
  /** Shows a preview, replacing the one showing. Matrices are copied. */
  show(spec: PreviewSpec): void;
  /** Places part `index` of the preview showing by a new matrix: one matrix per frame for a rigid move. */
  placePart(index: number, matrix: Matrix4): void;
  /**
   * Draws part `index` again after its scratch container changed (stretched faces), or from
   * `entities`, a scratch container that replaces it (a new push).
   */
  rebuildPart(index: number, entities?: Entities): void;
  /** Places node `index` of the preview showing by a new matrix, in front of its own transform. */
  placeNode(index: number, matrix: Matrix4): void;
  /** Stops the preview: the display shows exactly the model again. */
  clear(): void;
  /** Whether a preview shows. */
  readonly showing: boolean;
  /** True when a model change cleared the preview, until the next `show` or `clear`. */
  readonly stale: boolean;
}
