import type { Model } from '../core/Model';
import type { EntitySet } from './EntitySet';

/**
 * Esc in the Select tool and the Deselect command: clears the selection; with nothing selected,
 * leaves the group or component being edited.
 */
export function deselect(selection: EntitySet, model: Pick<Model, 'leave'>): void {
  if (selection.size) selection.clear();
  else model.leave();
}
